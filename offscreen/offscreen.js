// Offscreen document: owns the audio element and the read-aloud queue.
// It generates the next chunks while the current one plays (LOOKAHEAD) and
// reports state back to the background worker, which relays it to the page.
// Chrome offscreen documents can't use chrome.storage, so the API key arrives
// in the start message and is kept only in memory for this session.

import { generateSpeech, LazybirdError, PRICING_URL, PLATFORM_URL } from '../lib/api.js';

const LOOKAHEAD = 2;
const audio = new Audio();
let session = null;

/** Sends the current state to the background worker. `status` overrides the derived one. */
function report(status) {
  let state = { status: 'idle' };
  if (session) {
    state = {
      status: status || (audio.paused ? 'paused' : 'playing'),
      index: session.index,
      total: session.chunks.length,
      rate: session.rate,
      title: session.title,
    };
  } else if (status) {
    state.status = status;
  }
  chrome.runtime.sendMessage({ type: 'lb-offscreen-state', state }).catch(() => {});
}

function reportError(err) {
  const code = err instanceof LazybirdError ? err.code : '';
  const message = err instanceof LazybirdError ? err.message : 'Something went wrong while reading. Try again.';
  const url = code === 'credits' ? PRICING_URL : code === 'signin' ? PLATFORM_URL : '';
  endSession();
  chrome.runtime.sendMessage({ type: 'lb-offscreen-state', state: { status: 'error', code, message, url } }).catch(() => {});
}

function endSession() {
  if (session) {
    session.controller.abort();
    for (const clip of session.clips.values()) {
      if (clip.url) URL.revokeObjectURL(clip.url);
    }
  }
  session = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

/** Starts generating chunk i (if not started) and the ones after it. */
function ensure(s, i) {
  for (let k = i; k <= Math.min(i + LOOKAHEAD, s.chunks.length - 1); k++) {
    if (s.clips.has(k)) continue;
    const promise = generateSpeech({
      text: s.chunks[k],
      voiceId: s.voiceId,
      apiKey: s.apiKey,
      signal: s.controller.signal,
    })
      .then((blob) => ({ url: URL.createObjectURL(blob) }))
      .catch((error) => ({ error }));
    s.clips.set(k, { promise, url: '' });
    promise.then((result) => {
      const clip = s.clips.get(k);
      if (clip && result.url) clip.url = result.url;
    });
  }
}

async function playChunk(i) {
  const s = session;
  if (!s) return;
  if (i >= s.chunks.length) {
    endSession();
    report('done');
    return;
  }
  s.index = Math.max(0, i);
  ensure(s, s.index);
  report('loading');
  const result = await s.clips.get(s.index).promise;
  if (s !== session) return; // stopped or replaced while waiting
  if (result.error) {
    reportError(result.error);
    return;
  }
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

function start(msg) {
  endSession();
  session = {
    chunks: msg.chunks,
    voiceId: msg.voiceId,
    apiKey: msg.apiKey,
    title: msg.title || '',
    rate: msg.rate || 1,
    index: 0,
    clips: new Map(),
    controller: new AbortController(),
  };
  playChunk(0);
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
