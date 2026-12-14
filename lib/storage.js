// Settings in chrome.storage.local. The API key lives only here, on this device.

const DEFAULTS = {
  apiKey: '',
  speed: 1,
  voice: null, // { id, displayName, language, description, avatar } or null for the default
  avatarCache: {}, // voice id -> photo URL ('' when the voice list has none), for voices without one
};

export async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.local.set(patch);
}

export async function getApiKey() {
  return (await chrome.storage.local.get({ apiKey: '' })).apiKey;
}

export async function setApiKey(apiKey) {
  if (apiKey) await chrome.storage.local.set({ apiKey });
  else await chrome.storage.local.remove('apiKey');
}
