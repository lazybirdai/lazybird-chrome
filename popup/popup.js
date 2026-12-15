// Toolbar popup: sign-in, read buttons, now-playing controls, voice picker,
// speed, MP3 download of the selection, and sign-out.

import { getSettings, setSettings } from '../lib/storage.js';
import { getMe, listVoices, findVoiceAvatar, generateSpeech, DEFAULT_VOICE, READER_CHECKOUT_URL } from '../lib/api.js';
import { DOC_ORIGINS } from '../lib/docs.js';
import { splitIntoChunks } from '../lib/chunks.js';
import { mountConnect } from '../lib/connect.js';

const $ = (id) => document.getElementById(id);
const MAX_DOWNLOAD_CHARS = 5000;
const SEARCH_DELAY_MS = 300;
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" fill="currentColor"/></svg>';
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

let settings = null;
let apiKey = '';
let pollTimer = 0;
let searchTimer = 0;
let voiceRequest = 0;
let voices = null; // { q, sections: { myVoices: {items, cursor}, library: {items, cursor} } }
let avatarCache = {}; // voice id -> photo URL, for voices whose entry has no photo

const MAX_PILLS = 2; // a voice row shows at most two pills, on one line

// ---------------------------------------------------------------------------
// Helpers

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response) {
        reject(new Error('Lazybird did not answer. Reload the extension and try again.'));
        return;
      }
      if (response.ok) {
        resolve(response.data);
      } else {
        const err = new Error(response.error || 'Something went wrong.');
        err.code = response.code || '';
        reject(err);
      }
    });
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Shows an error (string or Error) in the element. Adds a plans link for out-of-credits. */
/** The Reader upsell card, for people who are out of free credits or free listening time. */
function showUpsell(err) {
  const card = $('upsell');
  const plans = !!err && (err.code === 'credits' || err.code === 'listening');
  card.hidden = !plans;
  if (!plans) return;
  $('upsell-title').textContent = err.code === 'listening'
    ? "You've used your free listening time."
    : "You've used your free credits.";
  $('upsell-link').href = READER_CHECKOUT_URL;
}

function setError(id, err) {
  const el = $(id);
  el.textContent = '';
  if (id === 'error') showUpsell(err);
  if (!err) {
    el.hidden = true;
    return;
  }
  el.append(typeof err === 'string' ? err : err.message);
  if (err.code === 'credits' || err.code === 'listening') {
    el.append(' ');
    const a = document.createElement('a');
    a.href = READER_CHECKOUT_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'See plans';
    el.append(a);
  }
  el.hidden = false;
}

function showView(id) {
  ['connect', 'home', 'voices'].forEach((view) => {
    $(view).hidden = view !== id;
  });
  $('footer').hidden = id === 'connect';
  $('chip').hidden = id === 'connect';
}

function languageOf(code) {
  if (!code) return '';
  try {
    return languageNames.of(code) || code;
  } catch (err) {
    return code;
  }
}

/** The voice's photo, or its first letter on the brand gradient when there is none. */
function avatarNode(voice, size = 40) {
  if (voice.avatar) {
    const img = document.createElement('img');
    img.className = 'avatar';
    img.src = voice.avatar;
    img.alt = '';
    img.width = size;
    img.height = size;
    return img;
  }
  const fallback = document.createElement('div');
  fallback.className = 'avatar-fallback';
  fallback.setAttribute('aria-hidden', 'true');
  fallback.style.width = size + 'px';
  fallback.style.height = size + 'px';
  fallback.textContent = (voice.displayName || '?').charAt(0).toUpperCase();
  return fallback;
}

/** Small tag pills for a voice: its language, then its style labels. */
function tagPills(voice, max = MAX_PILLS) {
  const tags = [];
  const language = languageOf(voice.language);
  if (language) tags.push(language);
  for (const label of voice.labels || []) {
    if (tags.length >= max) break;
    if (!tags.includes(label)) tags.push(label);
  }
  if (!tags.length && voice.description) tags.push(voice.description);
  return tags.slice(0, max).map((text) => {
    const pill = document.createElement('span');
    pill.className = 'pill';
    pill.textContent = text;
    return pill;
  });
}

function pickVoice(voice) {
  return {
    id: voice.id,
    displayName: voice.displayName,
    language: voice.language || '',
    description: voice.description || '',
    labels: (voice.labels || []).slice(0, 4),
    avatar: voice.avatar || '',
    previewUrl: voice.previewUrl || '',
  };
}

// ---------------------------------------------------------------------------
// Start-up

const connect = mountConnect($('connect'), {
  onSignedIn: async (key) => {
    apiKey = key;
    setError('error', null);
    await start();
  },
  returnToActiveTab: true,
});

async function init() {
  settings = await getSettings();
  apiKey = settings.apiKey;
  avatarCache = settings.avatarCache || {};
  setSpeedUI(settings.speed || 1);
  if (!apiKey) {
    showView('connect');
    return;
  }
  await start();
}

async function start() {
  showView('home');
  renderVoice();
  fillMissingAvatar().catch(() => {});
  await loadAccount();
  await refreshNow();
  clearInterval(pollTimer);
  pollTimer = setInterval(refreshNow, 1000);
}

async function loadAccount() {
  try {
    const me = await getMe(apiKey);
    const credits = me.credits ? `${me.credits.remaining.toLocaleString('en-US')} credits left` : '';
    const planName = me.plan && me.plan.name ? me.plan.name : '';
    // Plan and credits only: the footer never shows the account's email.
    $('account').textContent = [planName ? `${planName} plan` : '', credits].filter(Boolean).join(' · ');
    $('chip-initial').textContent = (planName || 'L').charAt(0).toUpperCase();
    $('chip-plan').textContent = planName || 'Signed in';
  } catch (err) {
    if (err.code === 'signin') {
      await signOut('Your sign-in has expired. Sign in again.');
      return;
    }
    $('account').textContent = err.message;
  }
}

async function signOut(message = '') {
  clearInterval(pollTimer);
  await sendToBackground({ type: 'lb-sign-out' }).catch(() => {});
  apiKey = '';
  settings = await getSettings();
  connect.reset();
  showView('connect');
  $('connect-error').textContent = message;
  $('connect-error').hidden = !message;
}

// ---------------------------------------------------------------------------
// Reading

async function read(scope) {
  setError('error', null);
  $('docs-allow').hidden = true;
  const tab = await activeTab();
  try {
    await sendToBackground({ type: 'lb-read', tabId: tab.id, scope });
    window.close(); // the page player takes over from here
  } catch (err) {
    setError('error', err);
    $('docs-allow').hidden = err.code !== 'docs-permission';
  }
}

/**
 * Asks for Google Docs access. Called straight from the click, as Chrome requires for the prompt,
 * then reads the open document.
 */
$('docs-allow').addEventListener('click', () => {
  chrome.permissions.request({ origins: DOC_ORIGINS }, (granted) => {
    if (chrome.runtime.lastError || !granted) {
      setError('error', 'Google Docs access was not allowed. Lazybird needs it to read Google Docs.');
      return;
    }
    read('page');
  });
});

const STATUS_TEXT = {
  preparing: () => 'Preparing your audio…',
  loading: (s) => `Making audio, part ${s.index + 1} of ${s.total}…`,
  playing: (s) => `Reading, part ${s.index + 1} of ${s.total}`,
  paused: (s) => `Paused, part ${s.index + 1} of ${s.total}`,
  done: () => 'Finished reading.',
};

async function refreshNow() {
  if (!apiKey) return;
  let state;
  try {
    state = await sendToBackground({ type: 'lb-get-state' });
  } catch (err) {
    return;
  }
  const now = $('now');
  if (!state || state.status === 'idle') {
    now.hidden = true;
    return;
  }
  now.hidden = false;
  const playing = ['playing', 'loading', 'preparing'].includes(state.status);
  now.classList.toggle('playing', playing);
  $('now-toggle').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('now-title').textContent = state.title || 'Lazybird';
  if (state.status === 'error') {
    $('now-status').textContent = '';
    setError('error', { message: state.message || 'Something went wrong.', code: state.code || '' });
  } else {
    $('now-status').textContent = STATUS_TEXT[state.status] ? STATUS_TEXT[state.status](state) : '';
  }
}

/** The chosen voice, or the default one. Its photo comes from the cache when the entry has none. */
function currentVoice() {
  const voice = settings.voice || DEFAULT_VOICE;
  return voice.avatar ? voice : { ...voice, avatar: avatarCache[voice.id] || '' };
}

/**
 * The built-in default voice has no photo. Look it up in the voice list once, cache it in
 * storage, then show it. A failed lookup is not cached, so the next open tries again.
 */
async function fillMissingAvatar() {
  const voice = currentVoice();
  if (voice.avatar || !apiKey || voice.id in avatarCache) return;
  try {
    const url = await findVoiceAvatar(apiKey, voice.id, voice.displayName);
    avatarCache = { ...avatarCache, [voice.id]: url };
    await setSettings({ avatarCache });
  } catch (err) {
    return;
  }
  renderVoice();
}

function renderVoice() {
  const voice = currentVoice();
  $('voice-name').textContent = voice.displayName;
  $('voice-art').replaceChildren(avatarNode(voice, 52));
  $('voice-tags').replaceChildren(...tagPills(voice));
  $('voice-preview').hidden = !voice.previewUrl;
}

function setSpeedUI(speed) {
  for (const button of $('speed').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === Number(speed)));
  }
}

// ---------------------------------------------------------------------------
// Voice picker

function openVoices() {
  showView('voices');
  $('voice-search').value = '';
  voices = { q: '', sections: { myVoices: { items: [], cursor: '' }, library: { items: [], cursor: '' } } };
  loadVoices('');
}

async function loadVoices(q, cursorSection = '') {
  const request = ++voiceRequest;
  setError('voices-error', null);
  try {
    const sections = ['myVoices', 'library'];
    for (const section of sections) {
      if (cursorSection && cursorSection !== section) continue;
      const cursor = cursorSection ? voices.sections[section].cursor : '';
      const page = await listVoices({ apiKey, section, q, cursor });
      if (request !== voiceRequest) return; // a newer search has started
      const state = voices.sections[section];
      if (!cursor) state.items = [];
      state.items.push(...(page[section] || []));
      state.cursor = page.nextCursor || '';
    }
    voices.q = q;
    renderVoiceList();
  } catch (err) {
    if (request !== voiceRequest) return;
    if (err.code === 'signin') {
      await signOut('Your sign-in has expired. Sign in again.');
      return;
    }
    setError('voices-error', err);
  }
}

/** One voice: the whole row picks it; the icon button previews it. */
function voiceRow(voice) {
  const row = document.createElement('div');
  row.className = 'voice-row';
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  const current = settings.voice || DEFAULT_VOICE;
  if (current.id === voice.id) {
    row.classList.add('selected');
    row.setAttribute('aria-current', 'true');
  }

  const info = document.createElement('div');
  info.className = 'info';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = voice.displayName;
  const pills = document.createElement('div');
  pills.className = 'pills';
  pills.append(...tagPills(voice));
  info.append(name, pills);

  const preview = document.createElement('button');
  preview.type = 'button';
  preview.className = 'icon-btn';
  preview.setAttribute('aria-label', `Preview ${voice.displayName}`);
  preview.innerHTML = PLAY_ICON;
  preview.disabled = !voice.previewUrl;
  preview.addEventListener('click', (event) => {
    event.stopPropagation();
    const player = $('preview');
    player.src = voice.previewUrl;
    player.play().catch(() => {});
  });

  const choose = async () => {
    settings = { ...settings, voice: pickVoice(voice) };
    await setSettings({ voice: settings.voice });
    renderVoice();
    showView('home');
  };
  row.addEventListener('click', choose);
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose();
    }
  });

  row.append(avatarNode(voice, 40), info, preview);
  return row;
}

function renderVoiceList() {
  const list = $('voice-list');
  list.textContent = '';
  const labels = { myVoices: 'My voices', library: 'Library' };
  let any = false;
  for (const section of ['myVoices', 'library']) {
    const state = voices.sections[section];
    if (!state.items.length) continue;
    any = true;
    const title = document.createElement('div');
    title.className = 'group-title';
    title.textContent = labels[section];
    list.append(title);
    state.items.forEach((voice) => list.append(voiceRow(voice)));
    if (state.cursor) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'link-btn more';
      more.textContent = 'Load more voices';
      more.addEventListener('click', () => {
        more.disabled = true;
        loadVoices(voices.q, section);
      });
      list.append(more);
    }
  }
  if (!any) {
    const empty = document.createElement('p');
    empty.className = 'muted small empty';
    empty.textContent = 'No voices match that search.';
    list.append(empty);
  }
}

$('voice-search').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  const q = event.target.value.trim();
  searchTimer = setTimeout(() => loadVoices(q), SEARCH_DELAY_MS);
});

$('voice-preview').addEventListener('click', () => {
  const voice = settings.voice || DEFAULT_VOICE;
  if (!voice.previewUrl) return;
  $('preview').src = voice.previewUrl;
  $('preview').play().catch(() => {});
});

$('voice-change').addEventListener('click', openVoices);
$('voices-back').addEventListener('click', () => showView('home'));

// ---------------------------------------------------------------------------
// Buttons

$('read-selection').addEventListener('click', () => read('selection'));

// PDF tabs: the reader page fetches the file, so the PDF's site is asked for once, from this click.
let pdfUrl = '';
async function setupPdf() {
  const tab = await activeTab();
  if (!tab || !/\.pdf([?#]|$)/i.test(tab.url || '') || !/^https?:/.test(tab.url)) return;
  pdfUrl = tab.url;
  $('read-pdf').hidden = false;
  $('pdf-hint').hidden = false;
}
$('read-pdf').addEventListener('click', () => {
  const origin = new URL(pdfUrl).origin + '/*';
  chrome.permissions.request({ origins: [origin] }, (granted) => {
    if (chrome.runtime.lastError || !granted) {
      setError('error', 'Lazybird needs access to this site to read its PDF.');
      return;
    }
    chrome.tabs.create({ url: chrome.runtime.getURL('reader/reader.html?url=' + encodeURIComponent(pdfUrl)) });
    window.close();
  });
});
setupPdf().catch(() => {});
$('read-page').addEventListener('click', () => read('page'));

$('now-toggle').addEventListener('click', () => sendToBackground({ type: 'lb-control', action: 'toggle' }).catch(() => {}));
$('now-stop').addEventListener('click', async () => {
  await sendToBackground({ type: 'lb-control', action: 'stop' }).catch(() => {});
  $('now').hidden = true;
});

$('speed').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-speed]');
  if (!button) return;
  const speed = Number(button.dataset.speed);
  setSpeedUI(speed);
  settings = { ...settings, speed };
  await sendToBackground({ type: 'lb-control', action: 'rate', value: speed }).catch(() => setSettings({ speed }));
});

$('download').addEventListener('click', async () => {
  setError('error', null);
  $('progress').hidden = true;
  const tab = await activeTab();
  let selected = '';
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(window.getSelection() || '').trim(),
    });
    selected = (injection && injection.result) || '';
  } catch (err) {
    setError('error', "Lazybird can't read this page. Reload it and try again.");
    return;
  }
  if (!selected) {
    setError('error', 'Select some text on the page first.');
    return;
  }
  if (selected.length > MAX_DOWNLOAD_CHARS) {
    setError('error', `Select up to ${MAX_DOWNLOAD_CHARS.toLocaleString('en-US')} characters to download.`);
    return;
  }

  const button = $('download');
  button.disabled = true;
  try {
    const voice = settings.voice || DEFAULT_VOICE;
    const chunks = splitIntoChunks(selected);
    const parts = [];
    $('progress').hidden = false;
    for (let i = 0; i < chunks.length; i++) {
      $('progress').textContent = `Making part ${i + 1} of ${chunks.length}…`;
      parts.push(await generateSpeech({ text: chunks[i], voiceId: voice.id, apiKey }));
    }
    const url = URL.createObjectURL(new Blob(parts, { type: 'audio/mpeg' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'lazybird-selection.mp3';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('progress').textContent = 'Download started.';
  } catch (err) {
    $('progress').hidden = true;
    if (err.code === 'signin') {
      await signOut('Your sign-in has expired. Sign in again.');
      return;
    }
    setError('error', err);
  } finally {
    button.disabled = false;
  }
});

$('sign-out').addEventListener('click', () => signOut(''));

init();
