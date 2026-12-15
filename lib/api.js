// Lazybird REST client shared by the background worker, the offscreen player,
// the popup and the welcome page. Pure fetch code: no chrome.* APIs here.

export const API_BASE = 'https://api.lazybird.app/v2';
export const APP_URL = 'https://www.lazybird.app';
export const PRICING_URL = 'https://www.lazybird.app/pricing';
// Reader checkout on the web: signs in, then Creem checkout. billing is 'yearly' or 'monthly'.
export function readerCheckoutUrl(period = 'yearly') {
  return `https://www.lazybird.app/studio/upgrade?plan=reader&billing=${period}&utm_source=chrome-extension`;
}
export const READER_CHECKOUT_URL = readerCheckoutUrl('yearly');
export const PLATFORM_URL = 'https://www.lazybird.app/platform';
export const DEFAULT_VOICE = {
  id: 'tgJ2Hes6DauwTg8kFrRPLN',
  displayName: 'Elyssia',
  language: 'en-US',
  description: 'YouTube Host',
  avatar: '',
  previewUrl: 'https://cdn.lazybird.app/global/voice-previews/tgJ2Hes6DauwTg8kFrRPLN/preview.mp3',
};

/** An error with a message that can be shown to the person using the extension. */
export class LazybirdError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.name = 'LazybirdError';
    this.status = status;
    this.code = code; // 'signin' | 'credits' | 'rate' | 'server' | 'network' | ''
  }
}

function friendlyError(status, message) {
  if (status === 401) return { code: 'signin', text: "Lazybird doesn't accept this API key. Sign in again." };
  if (status === 422) return { code: 'credits', text: "You're out of credits for this plan." };
  if (status === 429) return { code: 'rate', text: 'Too many requests at once. Wait a moment and try again.' };
  if (status >= 500) return { code: 'server', text: 'Lazybird had a problem making the audio. Try again in a moment.' };
  return { code: '', text: message || `Lazybird returned an error (${status}).` };
}

/**
 * Calls the REST API. Pass apiKey for signed-in calls; public calls (voice list,
 * sign-in) omit it. Returns the Response for successful calls.
 */
export async function api(path, { method = 'GET', body, apiKey = '', signal, signIn = false, accept } = {}) {
  const headers = {};
  if (apiKey && !signIn) headers['X-API-Key'] = apiKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accept) headers.Accept = accept;

  let response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new LazybirdError(0, "Couldn't reach Lazybird. Check your connection and try again.", 'network');
  }
  if (response.ok) return response;

  let message = '';
  try {
    const data = await response.json();
    const error = data && data.error;
    message = typeof error === 'string' ? error : (error && error.message) || '';
  } catch (err) {
    // Not JSON: fall through to the generic message.
  }
  // Sign-in errors are already written for people (expired code, wrong code).
  if (signIn && message && response.status < 500) {
    throw new LazybirdError(response.status, message.replace(/^(Error|Exception|Invalid Input): /, ''), 'signin');
  }
  const friendly = friendlyError(response.status, message.replace(/^(Error|Exception|Invalid Input): /, ''));
  throw new LazybirdError(response.status, friendly.text, friendly.code);
}

export async function requestSignInCode(email) {
  await api('/auth/request-code', { method: 'POST', body: { email }, signIn: true });
}

/** Trades the emailed 6-digit code for an API key for this browser. */
export async function verifySignInCode(email, code) {
  const response = await api('/auth/verify-code', {
    method: 'POST',
    body: { email, code, keyName: 'Chrome extension' },
    signIn: true,
  });
  const result = await response.json();
  return result.apiKey;
}

export async function getMe(apiKey) {
  return (await api('/me', { apiKey })).json();
}

/** One page of voices. Returns { myVoices, library, nextCursor }. */
export async function listVoices({ apiKey = '', section, q = '', cursor = '', limit = 30 } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (section) params.set('section', section);
  if (q) params.set('q', q);
  if (cursor) params.set('cursor', cursor);
  return (await api(`/voices?${params}`, { apiKey })).json();
}

/**
 * The photo URL for one voice id, found by searching its name in the voice list.
 * Returns '' when the list has no photo for it. Throws on network or sign-in errors.
 */
export async function findVoiceAvatar(apiKey, voiceId, displayName) {
  for (const section of ['myVoices', 'library']) {
    const page = await listVoices({ apiKey, section, q: displayName });
    const match = (page[section] || []).find((voice) => voice.id === voiceId);
    if (match) return match.avatar || '';
  }
  return '';
}

/**
 * Speech for one chunk of text as MP3 bytes (binary response, no JSON wrapper).
 * Speed is not sent: the player changes playbackRate, which costs no extra credits.
 */
export async function generateSpeech({ text, voiceId, apiKey, signal }) {
  const response = await api('/generate-speech', {
    method: 'POST',
    body: { voiceId, text },
    apiKey,
    signal,
  });
  return response.blob();
}
