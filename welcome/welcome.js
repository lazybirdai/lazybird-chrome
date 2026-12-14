// First-run welcome page: the sign-in form, then a short success message.

import { getSettings } from '../lib/storage.js';
import { mountConnect } from '../lib/connect.js';

const $ = (id) => document.getElementById(id);

function showSignedIn() {
  $('connect').hidden = true;
  $('signed-in').hidden = false;
  $('step-sign-in').querySelector('h2').textContent = '1. Signed in';
}

mountConnect($('connect'), { onSignedIn: showSignedIn });

getSettings().then((settings) => {
  if (settings.apiKey) showSignedIn();
});
