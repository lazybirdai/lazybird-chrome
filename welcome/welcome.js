// Onboarding, one stepped page: sign in, purpose, then either a voiceover voice pick (and finish),
// or the listener welcome (spoken by Elyssia from bundled audio, with word highlight). The welcome
// makes no API calls. Then pin the toolbar, a Reader offer for Free accounts (a step of its own, like the
// app's paywall), and a sample article with Listen.

import { getSettings, setSettings, getApiKey } from '../lib/storage.js';
import { mountConnect } from '../lib/connect.js';
import { listVoices, getMe, readerCheckoutUrl } from '../lib/api.js';

const $ = (id) => document.getElementById(id);
const SPEEDS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
// Words kept from the bundled takes. The welcome stops before "photo of a page" (a PDF is the only
// import the extension has, and a photo of a page is not). The speed line stops before "screen is off"
// (Chrome does not keep reading with the screen off). Both cut at a sentence end, and the text shows the same words.
const KEEP = { welcome: 11, speed: 15 };
const CUT_PAD_MS = 250;

let data = null; // audio/welcome.json: parts (text) and voices (takes with word timings)
let avatars = {}; // voice id -> photo URL ('' when the voice list has none)
let voice = null; // the chosen voice object from data.voices
let speed = 1;
let phase = 'idle';
let activeStop = null; // stops the take that is playing
let previewAudio = null;
let mePromise = null; // /me, prefetched as the pin step opens
let me = null; // the account, for the Reader offer
let sampleState = null;

const voiceById = (id) => data.voices.find((v) => v.id === id);
const initialOf = (v) => v.name.charAt(0);

function avatarNode(v, cls) {
  const url = avatars[v.id];
  if (url) {
    const img = document.createElement('img');
    img.className = cls;
    img.alt = '';
    img.src = url;
    return img;
  }
  const span = document.createElement('span');
  span.className = 'avatar-fallback';
  span.textContent = initialOf(v);
  return span;
}

let current = 'signin';

/** One screen at a time. Everything playing stops when the screen changes. */
function show(name) {
  current = name;
  stopTake();
  clearCoach();
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.dataset.screen !== name; });
  $('skip').hidden = name === 'done';
  if (name === 'pin') prefetchMe();
  if (name === 'offer') renderOffer();
  if (name === 'first') $('first-title').textContent = `What should ${voice.name} read first?`;
}

async function finish() {
  await setSettings({ onboardingDone: true });
  show('done');
}

// Sign in

function onSignedIn(_apiKey, { via } = {}) {
  $('connect').hidden = true;
  $('signed-in').hidden = false;
  $('signin-next').disabled = false;
  loadAvatars().catch(() => {});
  // Back from lazybird.app: the person already did the work there, so the tour goes on.
  if (via === 'web' && current === 'signin') setTimeout(() => show('purpose'), 900);
}

async function loadAvatars() {
  const apiKey = await getApiKey();
  if (!apiKey) return;
  const ids = new Set(data.voices.map((v) => v.id));
  const cache = { ...avatars };
  try {
    const page = await listVoices({ apiKey, section: 'library', limit: 100 });
    for (const v of [...(page.library || []), ...(page.myVoices || [])]) {
      if (ids.has(v.id)) cache[v.id] = v.avatar || '';
    }
  } catch {
    // Without photos the voices show their initials.
  }
  avatars = cache;
  await setSettings({ avatarCache: cache });
  renderVoiceCards();
  renderStage();
}

// Voices (cards for voiceovers, the sheet for listeners)

function renderVoiceCards() {
  const grid = $('voice-grid');
  grid.replaceChildren(...data.voices.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'voice-card';
    b.setAttribute('aria-pressed', String(voice.id === v.id));
    b.append(avatarNode(v, 'avatar'));
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = v.name;
    b.append(name);
    b.addEventListener('click', () => pickVoiceForVoiceovers(v));
    return b;
  }));
}

function renderSheet() {
  const list = $('sheet-list');
  list.replaceChildren(...data.voices.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'voice-card';
    b.setAttribute('aria-pressed', String(voice.id === v.id));
    b.append(avatarNode(v, 'avatar'));
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = v.name;
    b.append(name);
    b.addEventListener('click', () => chooseVoice(v));
    return b;
  }));
}

function renderStage() {
  const stage = $('stage-avatar');
  stage.replaceChildren(avatarNode(voice, 'avatar'));
  $('stage-name').textContent = voice.name;
}

function saveVoice(v) {
  voice = v;
  setSettings({
    voice: { id: v.id, displayName: v.name, language: 'en-US', description: '', avatar: avatars[v.id] || '', previewUrl: '' },
  });
}

function previewVoice(v) {
  stopTake();
  if (previewAudio) previewAudio.pause();
  previewAudio = new Audio(`audio/${v.takes.thanks.file}`);
  previewAudio.play().catch(() => {});
}

// Voiceovers: pick a voice, then finish. No welcome, no paywall.

function pickVoiceForVoiceovers(v) {
  saveVoice(v);
  renderVoiceCards();
  previewVoice(v);
}

// Listeners: the spoken welcome

/**
 * Plays one take of a voice and highlights each word from its bundled timing. `keep` is the number of
 * words to play (the take stops at the end of the last one). No network.
 */
function playTake(v, part, { keep, rate = 1, onEnd } = {}) {
  stopTake();
  const take = v.takes[part];
  const tokens = data.parts[part].split(/\s+/).filter(Boolean);
  const n = keep || tokens.length;
  const shown = tokens.slice(0, n).join(' ');
  const timings = take.words.slice(0, n);
  const endMs = n === tokens.length ? take.ms : timings[n - 1][1] + CUT_PAD_MS;
  const text = $('stage-text');
  text.textContent = shown;
  window.lbHighlight.clear();

  const audio = new Audio(`audio/${take.file}`);
  audio.playbackRate = rate;
  const hlPart = `${part}:${v.id}:${Date.now()}`; // a new part each time, so the highlight index is rebuilt
  let raf = 0;
  let last = -1;
  let done = false;

  const end = (callback) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    audio.pause();
    window.lbHighlight.clear();
    activeStop = null;
    if (callback) callback();
  };
  activeStop = () => end(null);

  const tick = () => {
    const t = audio.currentTime * 1000;
    if (t >= endMs || audio.ended) {
      end(onEnd);
      return;
    }
    let idx = -1;
    for (let i = 0; i < timings.length && timings[i][0] <= t; i++) idx = i;
    if (idx >= 0 && idx !== last) {
      last = idx;
      window.lbHighlight.apply(
        { part: hlPart, text: shown, words: tokens.slice(0, n).map((w) => ({ text: w })), word: idx },
        text,
      );
    }
    raf = requestAnimationFrame(tick);
  };

  audio.play().then(() => { raf = requestAnimationFrame(tick); }).catch(() => end(onEnd));
}

function stopTake() {
  if (activeStop) activeStop();
  if (previewAudio) previewAudio.pause();
}

function startWelcome() {
  show('welcome');
  voice = voiceById('tgJ2Hes6DauwTg8kFrRPLN') || data.voices[0]; // Elyssia, the voice of the welcome
  renderStage();
  setPhase('intro');
  playTake(voice, 'welcome', { keep: KEEP.welcome, onEnd: () => setPhase('voice-coach') });
}

function setPhase(next) {
  phase = next;
  clearCoach();
  $('stage-avatar').classList.toggle('clickable', next === 'voice-coach');
  $('stage-next').hidden = next !== 'speed-done';
  if (next === 'voice-coach') coachOn($('stage-avatar'), 'Pick a voice', 'Tap to choose who reads to you.', 'right');
  if (next === 'speed-coach') coachOn($('speed-chip'), 'Pick a speed', 'Tap to read faster or slower.', 'below');
}

/**
 * A bubble beside the target (side 'right': to its right, centred on it) or below it. Never over the text:
 * the avatar's bubble sits in the empty space beside the picture, the chip's below the controls.
 */
function coachOn(target, title, body, side) {
  clearCoach();
  target.classList.add('spot', 'spot-dim');
  const r = target.getBoundingClientRect();
  const c = $('coach');
  $('coach-title').textContent = title;
  $('coach-body').textContent = body;
  c.dataset.side = side;
  if (side === 'right') {
    c.style.left = `${r.right + 22}px`;
    c.style.top = `${r.top + r.height / 2}px`;
  } else {
    c.style.left = `${r.left + r.width / 2}px`;
    c.style.top = `${r.bottom + 18}px`;
  }
  c.hidden = false;
}

function clearCoach() {
  document.querySelectorAll('.spot').forEach((el) => el.classList.remove('spot', 'spot-dim'));
  $('coach').hidden = true;
}

function openSheet() {
  renderSheet();
  $('voice-sheet').hidden = false;
}

function closeSheet() {
  $('voice-sheet').hidden = true;
}

/** Choosing a voice (or closing the sheet, which keeps the current one) plays its thanks line. */
function chooseVoice(v) {
  closeSheet();
  saveVoice(v);
  renderStage();
  setPhase('thanks');
  playTake(v, 'thanks', { onEnd: () => setPhase('speed-coach') });
}

function cycleSpeed() {
  speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  $('speed-chip').textContent = `${speed}×`;
  setSettings({ speed });
}

function playSpeedLine() {
  setPhase('speed-line');
  playTake(voice, 'speed', { keep: KEEP.speed, rate: speed, onEnd: () => setPhase('speed-done') });
}

// First step: sample article with Listen (the listen path, through the extension's reader player)

const SAMPLE_TITLE = 'Why listening helps';
const sampleParagraphs = () => [...$('sample-text').querySelectorAll('p')].map((p) => p.textContent);

function showSampleState(s) {
  sampleState = s;
  if (!s) return;
  const playing = s.status === 'playing' || s.status === 'loading' || s.status === 'preparing';
  $('sample-listen').textContent = playing ? 'Pause' : s.status === 'paused' ? 'Resume' : 'Listen';
  const labels = { preparing: 'Preparing your audio…', loading: 'Making audio…', playing: 'Reading', paused: 'Paused', done: 'Finished reading.' };
  if (s.status === 'error') $('sample-status').textContent = s.message || 'Something went wrong.';
  else if (labels[s.status]) $('sample-status').textContent = labels[s.status];
  if (s.highlight && ['loading', 'playing', 'paused'].includes(s.status)) {
    window.lbHighlight.apply(s.highlight, $('sample-text'));
  } else {
    window.lbHighlight.clear();
  }
}

// Reader offer: a step of its own between pin and the first read, Free listeners only. The plan card
// follows the app's paywall: one Reader plan, yearly first, the trial only when checkout gives it
// (readerTrialDays from /me; otherwise "Subscribe" and the plain renewal line).

let offerPeriod = 'yearly';

async function fetchMe() {
  const apiKey = await getApiKey();
  if (!apiKey) return null;
  try {
    return await getMe(apiKey);
  } catch {
    return null; // Offline or signed out: no offer.
  }
}

function prefetchMe() {
  if (!mePromise) mePromise = fetchMe().then((m) => { me = m; return m; });
  return mePromise;
}

function renderOffer() {
  const trialDays = me && me.readerTrialDays;
  const trial = typeof trialDays === 'number' && trialDays > 0;
  $('offer-sub').textContent = `Books, PDFs, articles and notes, read by ${voice.name}.`;
  const avatar = $('offer-avatar');
  avatar.replaceChildren(avatarNode(voice, 'avatar'));
  $('offer-voice-name').textContent = voice.name;
  $('offer-voice-speed').textContent = `${speed}×`;
  const badge = $('offer-trial-badge');
  badge.hidden = !trial;
  if (trial) badge.textContent = `${trialDays} days free`;
  setOfferPeriod('yearly');
}

function setOfferPeriod(period) {
  offerPeriod = period;
  const yearly = period === 'yearly';
  document.querySelectorAll('.period-btn').forEach((b) => {
    const on = b.dataset.period === period;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  const trialDays = me && me.readerTrialDays;
  const trial = typeof trialDays === 'number' && trialDays > 0;
  $('offer-price').innerHTML = yearly ? '$72.00 <small>/yr</small>' : '$9.00 <small>/mo</small>';
  $('offer-per').textContent = yearly ? '$6.00 /mo' : '';
  $('offer-cta').textContent = trial ? `Try ${trialDays} days free` : 'Subscribe';
  $('offer-cta').href = readerCheckoutUrl(period);
  $('offer-fine').textContent = trial
    ? `Free for ${trialDays} days, then ${yearly ? '$72.00 a year' : '$9.00 a month'} until you cancel. The free days unlock listening; voiceover characters come with the first payment.`
    : `${yearly ? '$72.00 a year' : '$9.00 a month'}, renews until you cancel.`;
}

/** After pin: Free accounts get the Reader offer step, everyone else goes on to the first read. */
async function afterPin() {
  const account = await prefetchMe();
  show(account && account.plan && account.plan.tier === 'free' ? 'offer' : 'first');
}

// Wiring

async function init() {
  const settings = await getSettings();
  data = await (await fetch('audio/welcome.json')).json();
  avatars = settings.avatarCache || {};
  speed = settings.speed || 1;
  $('speed-chip').textContent = `${speed}×`;
  voice = voiceById('tgJ2Hes6DauwTg8kFrRPLN') || data.voices[0];

  mountConnect($('connect'), { onSignedIn });
  if (await getApiKey()) onSignedIn();

  $('skip').addEventListener('click', () => finish());
  $('signin-next').addEventListener('click', () => show('purpose'));

  $('purpose-next').addEventListener('click', async () => {
    const purpose = document.querySelector('input[name="purpose"]:checked').value;
    await setSettings({ purpose });
    if (purpose === 'voiceovers') {
      renderVoiceCards();
      show('voice-pick');
    } else {
      startWelcome();
    }
  });
  $('voice-pick-next').addEventListener('click', () => finish());

  $('stage-avatar').addEventListener('click', () => {
    if (phase === 'voice-coach') openSheet();
  });
  $('sheet-close').addEventListener('click', () => chooseVoice(voice));
  $('speed-chip').addEventListener('click', () => {
    if (phase === 'speed-coach' || phase === 'speed-done') {
      cycleSpeed();
      playSpeedLine();
    }
  });
  $('stage-next').addEventListener('click', () => show('pin'));

  $('pin-next').addEventListener('click', afterPin);
  $('first-next').addEventListener('click', () => finish());

  $('sample-listen').addEventListener('click', () => {
    if (sampleState && ['playing', 'loading', 'preparing', 'paused'].includes(sampleState.status)) {
      chrome.runtime.sendMessage({ type: 'lb-control', action: 'toggle' }).catch(() => {});
      return;
    }
    $('sample-status').textContent = 'Preparing your audio…';
    chrome.runtime.sendMessage(
      { type: 'lb-read-text', text: sampleParagraphs().join('\n'), title: SAMPLE_TITLE },
      (response) => {
        if (chrome.runtime.lastError || !response || !response.ok) {
          $('sample-status').textContent = (response && response.error) || 'Lazybird did not answer. Try again.';
        }
      },
    );
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'lb-state') showSampleState(msg.state);
  });
  chrome.runtime.sendMessage({ type: 'lb-get-state' }).then(showSampleState).catch(() => {});

  document.querySelectorAll('.period-btn').forEach((b) => {
    b.addEventListener('click', () => setOfferPeriod(b.dataset.period));
  });
  // The CTA opens checkout in a new tab and moves onboarding on to the first read.
  $('offer-cta').addEventListener('click', () => show('first'));
  $('offer-not-now').addEventListener('click', () => show('first'));

  $('done-close').addEventListener('click', () => window.close());
  show('signin');
  if (await getApiKey()) $('signin-next').disabled = false;
}

init().catch((err) => {
  $('connect-error').textContent = err.message || 'Something went wrong.';
  $('connect-error').hidden = false;
});
