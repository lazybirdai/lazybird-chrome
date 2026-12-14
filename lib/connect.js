// Sign-in form shared by the popup and the welcome page. Same flow as the
// Google Docs add-on: email -> 6-digit code -> API key, plus a paste-a-key fallback.

import { requestSignInCode, verifySignInCode, getMe, LazybirdError, PLATFORM_URL } from './api.js';
import { setApiKey } from './storage.js';

/**
 * @param {HTMLElement} root element that contains the markup in popup/popup.html
 * @param {{ onSignedIn: (apiKey: string) => void }} options
 */
export function mountConnect(root, { onSignedIn }) {
  const $ = (sel) => root.querySelector(sel);
  const forms = ['email-form', 'code-form', 'key-form'];
  let codeEmail = '';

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
      await setApiKey(apiKey);
      $('#code').value = '';
      onSignedIn(apiKey);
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
      await setApiKey(apiKey);
      $('#api-key').value = '';
      onSignedIn(apiKey);
    });
  });

  $('#use-key').addEventListener('click', () => showForm('key-form'));
  $('#code-back').addEventListener('click', () => showForm('email-form'));
  $('#key-back').addEventListener('click', () => showForm('email-form'));
  $('#platform-link').href = PLATFORM_URL + '?utm_source=chrome-extension&utm_medium=extension';

  return {
    reset() {
      codeEmail = '';
      $('#code').value = '';
      showForm('email-form');
    },
  };
}
