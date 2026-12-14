// Toolbar popup: sign-in, read buttons, now-playing controls, voice picker,
// speed, MP3 download of the selection, and sign-out.

import { getSettings, setSettings, setApiKey } from '../lib/storage.js';
import { getMe, listVoices, generateSpeech, DEFAULT_VOICE, PRICING_URL } from '../lib/api.js';
import { splitIntoChunks } from '../lib/chunks.js';
import { mountConnect } from '../lib/connect.js';

const $ = (id) => document.getElementById(id);
const MAX_DOWNLOAD_CHARS = 5000;
const SEARCH_DELAY_MS = 300;
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

let settings = null;
let apiKey = '';
let pollTimer = 0;
let searchTimer = 0;
let voiceRequest = 0;
let voices = null; // { q, sections: { myVoices: {items, cursor}, library: {items, cursor} } }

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
      if (response.ok) resolve(response.data);
      else reject(new Error(response.error || 'Something went wrong.'));
    });
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Shows an error (string or Error) in the element. Adds a plans link for out-of-credits. */
function setError(id, err) {
  const el = $(id);
  el.textContent = '';
  if (!err) {
    el.hidden = true;
    return;
  }
  el.append(typeof err === 'string' ? err : err.message);
  if (err.code === 'credits') {
    el.append(' ');
    const a = document.createElement('a');
    a.href = PRICING_URL + '?utm_source=chrome-extension';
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
}

function languageOf(code) {
  if (!code) return '';
  try {
    return languageNames.of(code) || code;
  } catch (err) {
    return code;
  }
}

function voiceMeta(voice) {
  const language = languageOf(voice.language);
  const description = voice.description || '';
  // Many descriptions already name the accent; skip repeating it.
  const shownLanguage = language && description.toLowerCase().includes(language.toLowerCase()) ? '' : language;
  return [shownLanguage, description].filter(Boolean).join(' · ');
}

function pickVoice(voice) {
  return {
    id: voice.id,
    displayName: voice.displayName,
    language: voice.language || '',
    description: voice.description || '',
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
});

async function init() {
  settings = await getSettings();
  apiKey = settings.apiKey;
  $('speed').value = String(settings.speed || 1);
  if (!apiKey) {
    showView('connect');
    return;
  }
  await start();
}

async function start() {
  showView('home');
  renderVoice();
  await loadAccount();
  await refreshNow();
  clearInterval(pollTimer);
  pollTimer = setInterval(refreshNow, 1000);
}

async function loadAccount() {
  try {
    const me = await getMe(apiKey);
    const credits = me.credits ? `${me.credits.remaining.toLocaleString('en-US')} credits left` : '';
    const plan = me.plan && me.plan.name ? `${me.plan.name} plan` : '';
    $('account').textContent = [me.email, plan, credits].filter(Boolean).join(' · ');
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
  const tab = await activeTab();
  try {
    await sendToBackground({ type: 'lb-read', tabId: tab.id, scope });
    window.close(); // the page player takes over from here
  } catch (err) {
    setError('error', err);
  }
}

const STATUS_TEXT = {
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
  $('now-title').textContent = state.title || 'Lazybird';
  $('now-toggle').textContent = state.status === 'playing' || state.status === 'loading' ? 'Pause' : 'Play';
  if (state.status === 'error') {
    $('now-status').textContent = '';
    setError('error', { message: state.message || 'Something went wrong.', code: state.code || '' });
  } else {
    $('now-status').textContent = STATUS_TEXT[state.status] ? STATUS_TEXT[state.status](state) : '';
  }
}

function renderVoice() {
  const voice = settings.voice || DEFAULT_VOICE;
  $('voice-name').textContent = voice.displayName;
  $('voice-meta').textContent = voiceMeta(voice);
  const avatar = $('voice-avatar');
  avatar.src = voice.avatar || '';
  avatar.hidden = !voice.avatar;
  $('voice-preview').hidden = !voice.previewUrl;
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

function voiceRow(voice) {
  const row = document.createElement('div');
  row.className = 'voice-row';
  if (voice.avatar) {
    const img = document.createElement('img');
    img.src = voice.avatar;
    img.alt = '';
    row.append(img);
  }
  const info = document.createElement('div');
  info.className = 'info';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = voice.displayName;
  const meta = document.createElement('div');
  meta.className = 'muted small';
  meta.textContent = voiceMeta(voice);
  info.append(name, meta);

  const preview = document.createElement('button');
  preview.type = 'button';
  preview.textContent = 'Preview';
  preview.disabled = !voice.previewUrl;
  preview.addEventListener('click', () => {
    const player = $('preview');
    player.src = voice.previewUrl;
    player.play().catch(() => {});
  });

  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'primary';
  choose.textContent = 'Use';
  choose.addEventListener('click', async () => {
    settings = { ...settings, voice: pickVoice(voice) };
    await setSettings({ voice: settings.voice });
    renderVoice();
    showView('home');
  });

  row.append(info, preview, choose);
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
      more.className = 'more';
      more.textContent = 'Load more';
      more.addEventListener('click', () => {
        more.disabled = true;
        loadVoices(voices.q, section);
      });
      list.append(more);
    }
  }
  if (!any) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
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
$('read-page').addEventListener('click', () => read('page'));

$('now-toggle').addEventListener('click', () => sendToBackground({ type: 'lb-control', action: 'toggle' }).catch(() => {}));
$('now-stop').addEventListener('click', async () => {
  await sendToBackground({ type: 'lb-control', action: 'stop' }).catch(() => {});
  $('now').hidden = true;
});

$('speed').addEventListener('change', async (event) => {
  const speed = Number(event.target.value);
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

