// Sign-in through lazybird.app, the way the website signs in: Google, Microsoft or
// email. The extension opens /studio/extension/connect in a tab; once the person
// is signed in there, the page makes an API key named "Chrome extension" and
// sends it here with chrome.runtime.sendMessage. Only the origins below can
// message the extension (manifest "externally_connectable"), and background.js
// checks the sender's origin again before it believes anything.

import { APP_URL } from './api.js';

/** The sites allowed to sign the extension in. Keep in step with manifest.json. */
export const WEB_SIGNIN_ORIGINS = ['https://www.lazybird.app', 'https://lazybird.app'];

/** The page that signs this extension in, for this extension's id. */
export function webSignInUrl(extensionId, base = APP_URL) {
  const url = new URL('/studio/extension/connect', base);
  url.searchParams.set('ext', extensionId);
  url.searchParams.set('utm_source', 'chrome-extension');
  return url.toString();
}

/** Whether a message came from a lazybird.app page (sender is chrome.runtime.MessageSender). */
export function isTrustedSender(sender, origins = WEB_SIGNIN_ORIGINS) {
  if (!sender) return false;
  let origin = sender.origin || '';
  if (!origin && sender.url) {
    try {
      origin = new URL(sender.url).origin;
    } catch {
      return false;
    }
  }
  return origins.includes(origin);
}

/** A key as the API hands them out: no spaces, a sane length. Anything else is turned away. */
export function looksLikeApiKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_\-.]{16,200}$/.test(value);
}
