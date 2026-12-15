// Sign-in form shared by the popup and the welcome page. First choice: sign in on
// lazybird.app (Google, Microsoft or email), which hands the key back to the
// extension (lib/web-signin.js). Fallbacks: email -> 6-digit code -> API key, the
// Google Docs add-on's flow, and pasting a key.

import { requestSignInCode, verifySignInCode, getMe, LazybirdError, PLATFORM_URL } from './api.js';
import { setApiKey } from './storage.js';

/**
 * @param {HTMLElement} root element that contains the markup in popup/popup.html
 * @param {{ onSignedIn: (apiKey: string, info: { via: 'web'|'code'|'key' }) => void, returnToActiveTab?: boolean }} options
 *   returnToActiveTab: after the website sign-in, go back to the tab that was active (the popup's page)
 */
export function mountConnect(root, { onSignedIn, returnToActiveTab = false }) {
  const $ = (sel) => root.querySelector(sel);
  const forms = ['email-form', 'code-form', 'key-form'];
  let codeEmail = '';
  let handledKey = '';

  /** Signed in, from any path ('web', 'code' or 'key'): once per key. */
  function signedIn(apiKey, via) {
    if (!apiKey || apiKey === handledKey) return;
    handledKey = apiKey;
    $('#web-signin-hint').hidden = true;
    onSignedIn(apiKey, { via });
  }

  /** Keeps a key typed or verified here; claims it first so the storage echo isn't taken for the website's. */
  async function keep(apiKey, via) {
    handledKey = apiKey; // a storage echo during the write is ignored
    await setApiKey(apiKey);
    handledKey = ''; // signedIn claims it again, before any later echo
    signedIn(apiKey, via);
  }

  function showError(err) {
    const box = $('#connect-error');
    if (!err) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.textContent = err instanceof LazybirdError || err.message ? err.message : String(err);
    box.hidden = false;
  }

  function showForm(id) {
    forms.forEach((f) => {
      $('#' + f).hidden = f !== id;
    });
    $('#use-key').hidden = id === 'key-form';
    // The lazybird.app button is the first choice; it steps aside while a code or key is typed.
    $('#web-signin').hidden = id !== 'email-form';
    $('#email-divider').hidden = id !== 'email-form';
    showError(null);
    const focusTarget = { 'email-form': '#email', 'code-form': '#code', 'key-form': '#api-key' }[id];
    $(focusTarget).focus();
  }

  /** Runs one sign-in step with its button disabled and any error shown. */
  async function step(button, busyText, run) {
    const text = button.textContent;
    showError(null);
    button.disabled = true;
    button.textContent = busyText;
    try {
      await run();
    } catch (err) {
      showError(err);
    } finally {
      button.disabled = false;
      button.textContent = text;
    }
  }

  $('#email-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const email = $('#email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showError(new Error('Enter your email address.'));
      return;
    }
    step($('#email-button'), 'Sending…', async () => {
      await requestSignInCode(email);
      codeEmail = email;
      $('#code-sent').textContent = `We sent a 6-digit code to ${email}. It can take a minute to arrive.`;
      showForm('code-form');
    });
  });

  $('#code-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const code = $('#code').value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      showError(new Error('Enter the 6-digit code from the email.'));
      return;
    }
    step($('#code-button'), 'Signing in…', async () => {
      const apiKey = await verifySignInCode(codeEmail, code);
      $('#code').value = '';
      await keep(apiKey, 'code');
    });
  });

  $('#key-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const apiKey = $('#api-key').value.trim();
    if (!apiKey) {
      showError(new Error('Paste your API key first.'));
      return;
    }
    step($('#key-button'), 'Checking…', async () => {
      try {
        await getMe(apiKey);
      } catch (err) {
        if (err.status === 401) {
          throw new Error("Lazybird doesn't recognize this API key. Copy it again from your Lazybird platform page.");
        }
        throw err;
      }
      $('#api-key').value = '';
      await keep(apiKey, 'key');
    });
  });

  $('#web-signin').addEventListener('click', async () => {
    showError(null);
    // From the popup, come back to the page it was opened on; the welcome page is its own tab.
    let returnTabId = null;
    if (returnToActiveTab) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      returnTabId = tab?.id ?? null;
    }
    const reply = await chrome.runtime.sendMessage({ type: 'lb-web-signin', returnTabId });
    if (!reply?.ok) {
      showError(new Error("Couldn't open lazybird.app. Try again, or use the email code below."));
      return;
    }
    $('#web-signin-hint').hidden = false;
  });

  // The website's key arrives in the background; this page hears it through storage.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.apiKey?.newValue) signedIn(changes.apiKey.newValue, 'web');
  });

  $('#use-key').addEventListener('click', () => showForm('key-form'));
  $('#code-back').addEventListener('click', () => showForm('email-form'));
  $('#key-back').addEventListener('click', () => showForm('email-form'));
  $('#platform-link').href = PLATFORM_URL + '?utm_source=chrome-extension&utm_medium=extension';

  return {
    reset() {
      codeEmail = '';
      handledKey = '';
      $('#web-signin-hint').hidden = true;
      $('#code').value = '';
      showForm('email-form');
    },
  };
}
