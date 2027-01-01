// Background service worker: context menu, keyboard shortcuts and the message
// hub between the popup, the page player and the offscreen audio document.

import { getSettings, setSettings, getApiKey, setApiKey, getDeviceId } from './lib/storage.js';
import { DOC_ORIGINS } from './lib/docs.js';
import { DEFAULT_VOICE, getMe } from './lib/api.js';
import { webSignInUrl, isTrustedSender, looksLikeApiKey } from './lib/web-signin.js';

const OFFSCREEN_PATH = 'offscreen/offscreen.html';
const MENU_SELECTION = 'lb-read-selection';
const MENU_PAGE = 'lb-read-page';
const SIGN_IN_MESSAGE = 'Sign in first: click the Lazybird icon in the toolbar.';

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_SELECTION, title: 'Read with Lazybird', contexts: ['selection'] });
    chrome.contextMenus.create({ id: MENU_PAGE, title: 'Read this page with Lazybird', contexts: ['page'] });
  });
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  }
});

/** Runs in the page. Must be self-contained: it is serialized into the tab. */
function extractText(scope) {
  const MAX = 20000;
  const title = document.title || location.hostname;
  const selection = String(window.getSelection ? window.getSelection() : '').trim();
  if (scope === 'selection' || (scope === 'auto' && selection)) {
    return { title, text: selection, source: 'selection' };
  }

  const SKIP = [
    'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed',
    'video', 'audio', 'nav', 'footer', 'aside', 'header', 'form', 'button', 'input', 'select',
    'textarea', 'dialog', '[hidden]', '[aria-hidden="true"]', '[role="navigation"]',
    '[role="banner"]', '[role="contentinfo"]', '[role="complementary"]', '[role="dialog"]',
    '[role="search"]', '[role="menu"]', 'figure', '.infobox', 'sup', '.reference', '.navbox',
    '.reflist', '.references', '.mw-references-wrap', '.mw-editsection', '.hatnote',
    '.catlinks', '.printfooter', '.toc', '#toc', '.share', '.sharing', '.social', '.comments',
    '#comments', '.advertisement', '.ad', '[class*="cookie"]',
  ].join(',');

  const textLen = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().length;
  const linkDensity = (el) => {
    const total = textLen(el);
    if (!total) return 1;
    let links = 0;
    el.querySelectorAll('a').forEach((a) => {
      links += textLen(a);
    });
    return Math.min(1, links / total);
  };

  // 1. Prefer an explicit article or main region when it has real text.
  let root = null;
  let best = 0;
  document.querySelectorAll('article, main, [role="main"]').forEach((el) => {
    const n = textLen(el);
    if (n > best) {
      best = n;
      root = el;
    }
  });

  // 2. Otherwise score each container by the paragraph text it holds.
  const descend = (start) => {
    // Walk down to the deepest element that still holds most of the text
    // (for pages built from layout tables and <br> lines, with no <p> tags).
    const total = textLen(start);
    let cur = start;
    for (;;) {
      const next = [...cur.children].find((c) => !c.matches(SKIP) && textLen(c) >= total * 0.6);
      if (!next) return cur;
      cur = next;
    }
  };
  if (!root || best < 400) {
    const scores = new Map();
    document.querySelectorAll('p').forEach((p) => {
      if (p.closest(SKIP)) return;
      const n = textLen(p);
      if (n < 40) return;
      let parent = p.parentElement;
      for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
        scores.set(parent, (scores.get(parent) || 0) + n / (1 + depth));
      }
    });
    let bestScore = 0;
    scores.forEach((score, el) => {
      const weighted = score * (1 - linkDensity(el));
      if (weighted > bestScore && el !== document.body) {
        bestScore = weighted;
        root = el;
      }
    });
    if (!root || root === document.body) root = descend(document.body);
  }

  // 3. Copy the region, drop the skipped parts, and keep one line per block.
  const clone = root.cloneNode(true);
  clone.querySelectorAll(SKIP).forEach((n) => n.remove());
  // A list made of links to this same page is its table of contents: a menu, not something to read.
  const toHere = (a) => a.hash && a.origin === location.origin && a.pathname === location.pathname;
  clone.querySelectorAll('ul, ol').forEach((list) => {
    const links = [...list.querySelectorAll('a[href]')].filter(toHere);
    const linked = links.reduce((sum, a) => sum + textLen(a), 0);
    if (links.length > 1 && linked >= textLen(list) * 0.8) list.remove();
  });
  const BLOCK = new Set([
    'P', 'DIV', 'SECTION', 'ARTICLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL',
    'BLOCKQUOTE', 'PRE', 'DD', 'DT', 'DL', 'TR', 'TD', 'TH', 'FIGCAPTION', 'BR',
  ]);
  let out = '';
  let lastBlock = null;
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName === 'BR') out += '\n';
      continue;
    }
    let block = node.parentElement;
    while (block && block !== clone && !BLOCK.has(block.tagName)) block = block.parentElement;
    if (block !== lastBlock) {
      out += '\n';
      lastBlock = block;
    }
    out += node.nodeValue;
  }
  // Stop at reference-style sections (Wikipedia and similar): they're read as noise.
  const END_SECTIONS = /^(see also|references|external links|further reading|notes|bibliography|sources)$/i;
  const CONTENTS_LABEL = /^(on this page|in this article|table of contents|contents)\s*[+:]?$/i;
  const lines = out
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 1 && !CONTENTS_LABEL.test(line));
  const cutAt = lines.findIndex((line, i) => i > 0 && line.length < 30 && END_SECTIONS.test(line));
  let text = (cutAt > 0 ? lines.slice(0, cutAt) : lines).join('\n');
  if (text.length > MAX) {
    const cut = text.lastIndexOf('\n', MAX);
    text = text.slice(0, cut > 0 ? cut : MAX);
  }
  return { title, text, source: 'page' };
}

const DOC_URL = /^https:\/\/docs\.google\.com\/document\/d\/([A-Za-z0-9_-]+)/;


/** Runs in a Google Docs tab: the document's title, for the library name. */
function docTitle() {
  return document.title.replace(/\s*-\s*Google Docs\s*$/, '');
}

/**
 * The text of a Google Doc through its plain-text export, fetched by the service worker with the reader's
 * own sign-in (credentials: include). Docs draws its pages on a canvas, so the page text is not used.
 * The export redirects to a file host, which the content script can't read (CORS); the worker can, with
 * the optional host access above.
 */
async function readGoogleDoc(tab, docId) {
  if (!(await chrome.permissions.contains({ origins: DOC_ORIGINS }))) {
    const err = new Error('Allow Google Docs in the Lazybird popup once, then try again.');
    err.code = 'docs-permission';
    throw err;
  }
  let response;
  try {
    response = await fetch(`https://docs.google.com/document/d/${docId}/export?format=txt`, { credentials: 'include' });
  } catch (err) {
    throw new Error("Lazybird couldn't reach this Google Doc. Check your connection and try again.");
  }
  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? "This Google Doc can't be read: its owner has turned off viewing or download."
        : "Lazybird couldn't open this Google Doc. Check that you can view it, then try again."
    );
  }
  const text = (await response.text()).replace(/^\uFEFF/, '').trim();
  if (!text) throw new Error('This Google Doc has no text to read.');
  let title = 'Google Doc';
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: docTitle });
    title = (injection && injection.result) || title;
  } catch (err) {
    // The title is only for the library name; the default is fine.
  }
  return { title, text, source: 'page' };
}

function isReadable(url = '') {
  return /^https?:\/\//.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url);
}

/** The name of the listen document in the library: the page title, or the first words of a selection. */
function libraryTitle(extracted) {
  if (extracted.source !== 'selection') return extracted.title;
  const words = extracted.text.split(/\s+/).filter(Boolean);
  const head = words.slice(0, 10).join(' ');
  return (words.length > 10 ? head + '…' : head).slice(0, 120);
}

async function showPlayer(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content/highlight.js', 'content/selection-play.js', 'content/player.js'],
  });
  await chrome.tabs.sendMessage(tabId, { type: 'lb-show' }).catch(() => {});
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Play the speech Lazybird generates for the page the user asked to read.',
  });
}

/** Reads the selection (scope 'selection'), the page ('page') or either ('auto'). */
async function readTab(tab, scope) {
  if (!tab || tab.id === undefined) throw new Error('Open a web page first.');
  if (!isReadable(tab.url)) {
    throw new Error("Lazybird can't read this page. Open a regular web page (http or https) and try again.");
  }
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error(SIGN_IN_MESSAGE);

  let extracted;
  const doc = DOC_URL.exec(tab.url || '');
  if (doc) {
    // Docs draws its text on a canvas and keeps the selection out of the page, so a selection can't be read.
    if (scope === 'selection') {
      throw new Error("Google Docs doesn't share the selected text with extensions. Use Read page to listen to the whole document.");
    }
    extracted = await readGoogleDoc(tab, doc[1]);
  } else {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractText,
        args: [scope],
      });
      extracted = injection && injection.result;
    } catch (err) {
      throw new Error("Lazybird can't read this page. Reload it and try again.");
    }
  }
  if (!extracted || !extracted.text) {
    throw new Error(scope === 'selection' ? 'Select some text on the page first.' : 'No readable text found on this page.');
  }

  const settings = await getSettings();
  const deviceId = await getDeviceId();
  await showPlayer(tab.id);
  await chrome.storage.session.set({ readTabId: tab.id });
  await ensureOffscreen();
  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'start',
    text: extracted.text,
    // The library shows this name: the page title, or the first words of a selection.
    title: libraryTitle(extracted),
    voiceId: (settings.voice || DEFAULT_VOICE).id,
    rate: settings.speed || 1,
    apiKey,
    deviceId,
  });
  return { title: extracted.title, source: extracted.source };
}

/** Reads text the extension page already holds (the PDF reader). The state goes to the extension pages. */
async function readText(text, title, tab = null) {
  if (!text || !text.trim()) throw new Error('Select some text on the page first.');
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error(SIGN_IN_MESSAGE);
  const settings = await getSettings();
  const deviceId = await getDeviceId();
  // A web tab (the Listen pill) shows its mini player and highlight; an extension page keeps its own.
  if (tab && tab.id !== undefined && isReadable(tab.url)) {
    await showPlayer(tab.id);
    await chrome.storage.session.set({ readTabId: tab.id });
  } else {
    await chrome.storage.session.remove('readTabId');
  }
  await ensureOffscreen();
  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'start',
    text,
    title: title || 'PDF',
    voiceId: (settings.voice || DEFAULT_VOICE).id,
    rate: settings.speed || 1,
    apiKey,
    deviceId,
  });
  return { title };
}

/** Shows an error in the page player (used when the read came from a menu or shortcut). */
async function reportToTab(tab, message) {
  if (!tab || tab.id === undefined || !isReadable(tab.url)) return;
  try {
    await showPlayer(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: 'lb-error', message });
  } catch (err) {
    // The page can't take the player (for example, an unloaded tab); nothing else to do.
  }
}

async function runFromMenu(tab, scope) {
  try {
    await readTab(tab, scope);
  } catch (err) {
    await reportToTab(tab, err.message);
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_SELECTION) runFromMenu(tab, 'selection');
  if (info.menuItemId === MENU_PAGE) runFromMenu(tab, 'page');
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (command === 'read-selection-or-page') runFromMenu(tab, 'auto');
  if (command === 'toggle-playback') control('toggle');
});

/** Forwards a playback control to the offscreen player. */
async function control(action, value) {
  if (action === 'rate') await setSettings({ speed: value });
  if (!(await chrome.offscreen.hasDocument())) return;
  await chrome.runtime.sendMessage({ target: 'offscreen', type: action, value }).catch(() => {});
}

/** Keeps the last player state so the popup can show it. Relays it to the page player. */
async function handleOffscreenState(state) {
  await chrome.storage.session.set({ lbState: state });
  const { readTabId } = await chrome.storage.session.get('readTabId');
  if (readTabId !== undefined) {
    chrome.tabs.sendMessage(readTabId, { type: 'lb-state', state }).catch(() => {});
  }
  // Extension pages (the PDF reader) listen for the same state.
  chrome.runtime.sendMessage({ type: 'lb-state', state }).catch(() => {});
  if (state.status === 'idle' || state.status === 'done' || state.status === 'error') {
    if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument().catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  const respond = (promise) => {
    promise.then(
      (data) => sendResponse({ ok: true, data }),
      (err) => sendResponse({ ok: false, error: err.message || String(err), code: err.code || '' })
    );
    return true; // keep the channel open for the async answer
  };

  switch (msg.type) {
    case 'lb-offscreen-state':
      handleOffscreenState(msg.state);
      return false;
    case 'lb-read':
      // Popup buttons: the popup passes the tab it was opened on.
      return respond(
        (async () => {
          const tab = await chrome.tabs.get(msg.tabId);
          return readTab(tab, msg.scope);
        })()
      );
    case 'lb-control':
      return respond(control(msg.action, msg.value));
    case 'lb-read-text':
      // The PDF reader page: its text, read in the page's own player (no web tab).
      return respond(readText(msg.text, msg.title));
    case 'lb-read-selection':
      // The Listen pill on a web page: the selected text, with that tab's mini player.
      return respond(readText(msg.text, msg.title, sender.tab));
    case 'lb-get-state':
      return respond(chrome.storage.session.get('lbState').then((s) => s.lbState || { status: 'idle' }));
    case 'lb-web-signin':
      // Popup or welcome page: sign in on lazybird.app. The popup passes the tab to come back to.
      return respond(startWebSignIn(msg.returnTabId ?? sender.tab?.id ?? null));
    case 'lb-sign-out':
      return respond(
        (async () => {
          await control('stop');
          await setApiKey('');
          await chrome.storage.session.remove(['lbState', 'readTabId']);
        })()
      );
    default:
      return false;
  }
});

// ---- Sign-in through lazybird.app (see lib/web-signin.js) ----

/** Opens the website's sign-in for this extension, and remembers where to come back to. */
async function startWebSignIn(returnTabId) {
  const tab = await chrome.tabs.create({ url: webSignInUrl(chrome.runtime.id) });
  await chrome.storage.session.set({ webSignIn: { connectTabId: tab.id, returnTabId } });
  return { tabId: tab.id };
}

/** After the key is stored: back to the tab sign-in started from, closing the sign-in tab. */
async function finishWebSignIn(senderTabId) {
  const { webSignIn } = await chrome.storage.session.get('webSignIn');
  await chrome.storage.session.remove('webSignIn');
  // Only a tab we opened is closed; a sign-in page someone opened themselves stays, showing success.
  if (!webSignIn || senderTabId == null || webSignIn.connectTabId !== senderTabId) return;
  await new Promise((resolve) => setTimeout(resolve, 1200)); // the page's "signed in" shows first
  if (webSignIn.returnTabId != null) {
    try {
      const back = await chrome.tabs.update(webSignIn.returnTabId, { active: true });
      await chrome.windows.update(back.windowId, { focused: true });
    } catch {
      // That tab was closed meanwhile: stay where we are.
    }
  }
  try {
    await chrome.tabs.remove(senderTabId);
  } catch {
    // Already closed.
  }
}

/** Checks a key from the website with the API, then keeps it like any other sign-in. */
async function acceptWebKey(apiKey) {
  if (!looksLikeApiKey(apiKey)) throw new Error('That is not a Lazybird API key.');
  await getMe(apiKey); // throws when Lazybird doesn't accept it
  await setApiKey(apiKey);
}

chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  // The manifest already limits who can call; this is the second lock.
  if (!isTrustedSender(sender)) {
    sendResponse({ ok: false, error: 'untrusted' });
    return false;
  }
  switch (msg?.type) {
    case 'lazybird:ping':
      sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
      return false;
    case 'lazybird:connect':
      acceptWebKey(msg.apiKey).then(
        () => {
          sendResponse({ ok: true });
          finishWebSignIn(sender.tab?.id ?? null);
        },
        (err) => sendResponse({ ok: false, error: err.message || String(err) })
      );
      return true;
    default:
      sendResponse({ ok: false, error: 'unknown' });
      return false;
  }
});
