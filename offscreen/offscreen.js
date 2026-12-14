// Offscreen document: owns the audio element and the read-aloud queue.
// A read becomes a listen document on Lazybird's listening path (lib/listen.js). Its blocks are the
// parts; the next parts are made while the current one plays (LOOKAHEAD). The word being said is
// worked out from the audio clock and the server's word timings, and sent with the state so the
// page can highlight it. The background worker relays the state to the page and the popup.
// Chrome offscreen documents can't use chrome.storage, so the API key arrives in the start message
// and is kept only in memory for this session.

import { LazybirdError, PLATFORM_URL, READER_CHECKOUT_URL } from '../lib/api.js';
import { claimListening, createDocument, waitForImport, scriptBlocks, blockText, takeOf } from '../lib/listen.js';

const LOOKAHEAD = 2;
const TICK_MS = 120;
const audio = new Audio();
let session = null;

/** Index of the word being said at `time` seconds, or -1 before the first word. */
function wordAt(words, time) {
  let index = -1;
  for (let i = 0; i < words.length; i++) {
    if (words[i].start <= time) index = i;
    else break;
  }
  return index;
}

/** Sends the current state to the background worker. `status` overrides the derived one. */
function report(status) {
  let state = { status: 'idle' };
  if (session) {
    const current = session.current;
    state = {
      status: status || (audio.paused ? 'paused' : 'playing'),
      index: session.index,
      total: session.blocks.length,
      rate: session.rate,
      title: session.title,
      // The part on screen and the word being said, for the page highlight.
      highlight: current
        ? { part: session.index, text: current.text, words: current.words, word: wordAt(current.words, audio.currentTime) }
        : null,
    };
  } else if (status) {
    state.status = status;
  }
  chrome.runtime.sendMessage({ type: 'lb-offscreen-state', state }).catch(() => {});
}

function reportError(err) {
  const code = err instanceof LazybirdError ? err.code : '';
  const message = err instanceof LazybirdError ? err.message : 'Something went wrong while reading. Try again.';
  const url = code === 'credits' || code === 'listening' ? READER_CHECKOUT_URL : code === 'signin' ? PLATFORM_URL : '';
  endSession();
  chrome.runtime.sendMessage({ type: 'lb-offscreen-state', state: { status: 'error', code, message, url } }).catch(() => {});
}

function endSession() {
  if (session) {
    session.controller.abort();
    for (const url of session.urls) URL.revokeObjectURL(url);
  }
  session = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

/** Starts making part k (if not started): its audio and word timings. */
function ensure(s, i) {
  for (let k = i; k <= Math.min(i + LOOKAHEAD, s.blocks.length - 1); k++) {
    if (s.clips.has(k)) continue;
    const text = s.texts[k];
    const promise = takeOf(s.apiKey, { deviceId: s.deviceId, projectId: s.projectId, block: s.blocks[k] }, s.controller.signal)
      .then((take) => {
        const url = URL.createObjectURL(take.blob);
        s.urls.push(url);
        return { url, text, words: take.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) };
      })
      .catch((error) => ({ error }));
    s.clips.set(k, { promise });
  }
}

async function playChunk(i) {
  const s = session;
  if (!s) return;
  if (i >= s.blocks.length) {
    endSession();
    report('done');
    return;
  }
  s.index = Math.max(0, i);
  s.current = null;
  s.lastWord = -2;
  ensure(s, s.index);
  report('loading');
  const result = await s.clips.get(s.index).promise;
  if (s !== session) return; // stopped or replaced while waiting
  if (result.error) {
    reportError(result.error);
    return;
  }
  s.current = result;
  audio.src = result.url;
  audio.playbackRate = s.rate;
  try {
    await audio.play();
  } catch (err) {
    // Autoplay can be refused; the user can press play in the player.
    report('paused');
  }
  ensure(s, s.index + 1);
}

/** Lists the parts and starts the first one. The import runs on the server while the state says "preparing". */
async function prepare(s, text, voiceId) {
  const signal = s.controller.signal;
  await claimListening(s.apiKey, s.deviceId, signal);
  s.projectId = await createDocument(s.apiKey, { title: s.title, text, voiceId }, signal);
  const project = await waitForImport(s.apiKey, s.projectId, { signal, onTick: () => s === session && report('preparing') });
  s.blocks = scriptBlocks(project);
  s.texts = s.blocks.map(blockText);
  if (!s.blocks.length) throw new LazybirdError(0, 'No readable text found on this page.', '');
  return s === session;
}

audio.addEventListener('playing', () => report('playing'));
audio.addEventListener('pause', () => {
  if (session && !audio.ended) report('paused');
});
audio.addEventListener('ended', () => {
  if (session) playChunk(session.index + 1);
});
audio.addEventListener('error', () => {
  if (session && audio.getAttribute('src')) {
    reportError(new Error('This audio could not be played. Try again.'));
  }
});

// Follows the audio clock: reports only when the word being said changes.
setInterval(() => {
  const s = session;
  if (!s || !s.current || audio.paused) return;
  const word = wordAt(s.current.words, audio.currentTime);
  if (word !== s.lastWord) {
    s.lastWord = word;
    report();
  }
}, TICK_MS);

function start(msg) {
  endSession();
  const s = {
    apiKey: msg.apiKey,
    deviceId: msg.deviceId,
    voiceId: msg.voiceId,
    title: msg.title || '',
    rate: msg.rate || 1,
    index: 0,
    blocks: [],
    texts: [],
    projectId: '',
    current: null,
    lastWord: -2,
    clips: new Map(),
    urls: [],
    controller: new AbortController(),
  };
  session = s;
  report('preparing');
  prepare(s, msg.text, msg.voiceId)
    .then((ready) => {
      if (ready) playChunk(0);
    })
    .catch((error) => {
      if (s === session) reportError(error);
    });
}

async function handle(msg) {
  switch (msg.type) {
    case 'start':
      start(msg);
      break;
    case 'toggle':
      if (!session) break;
      if (audio.paused) {
        if (audio.getAttribute('src') && !audio.ended) await audio.play().catch(() => {});
        else playChunk(session.index);
      } else {
        audio.pause();
      }
      break;
    case 'skip':
      if (session) playChunk(session.index + msg.value);
      break;
    case 'rate':
      if (session) {
        session.rate = msg.value;
        audio.playbackRate = msg.value;
        report();
      }
      break;
    case 'stop':
      endSession();
      report('idle');
      break;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  sendResponse({ ok: true }); // answer at once so the sender's promise resolves
  handle(msg);
  return false;
});
