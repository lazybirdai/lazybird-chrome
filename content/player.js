// Mini player injected on demand (chrome.scripting). Lives in a Shadow DOM so
// page CSS can't restyle it. It only sends controls and draws the state the
// background worker relays; the audio itself plays in the offscreen document.

(() => {
  if (window.__lazybirdPlayer) {
    window.__lazybirdPlayer.show();
    return;
  }

  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
  const host = document.createElement('div');
  host.setAttribute('data-lazybird-player', '');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; right: 16px; bottom: 16px;';
  const root = host.attachShadow({ mode: 'closed' });
  // Styles go in as a constructable stylesheet: a <style> element would be blocked
  // on pages whose Content-Security-Policy forbids inline styles.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`  :host { all: initial; }
  .card {
    font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    color: #000; background: #FCF5EE; border: 1px solid #3F3F45; border-radius: 12px;
    box-shadow: 0 8px 24px rgba(0,0,0,.18); width: 280px; box-sizing: border-box; padding: 10px 12px;
  }
  .head { display: flex; align-items: center; gap: 8px; cursor: move; user-select: none; }
  .title { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  button, select {
    font: inherit; color: #000; background: #fff; border: 1px solid #3F3F45; border-radius: 8px;
    height: 30px; min-width: 30px; padding: 0 6px; cursor: pointer; box-sizing: border-box;
  }
  button:focus-visible, select:focus-visible, a:focus-visible { outline: 2px solid #F98003; outline-offset: 2px; }
  button.primary { background: #F63912; color: #fff; border-color: #F63912; font-weight: 600; min-width: 64px; }
  button.close { border: none; background: transparent; font-size: 18px; min-width: 24px; padding: 0; }
  .row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
  .status { margin-top: 8px; color: #3F3F45; min-height: 1.4em; }
  .status.error { color: #B3260B; }
  .status a { color: #B3260B; }
  .foot { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 12px; }
  .brand { color: #000; font-weight: 700; text-decoration: none; }
  .brand span { color: #F63912; }
  [hidden] { display: none !important; }`);
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = `
    
    <div class="card" role="region" aria-label="Lazybird reader">
      <div class="head">
        <div class="title">Lazybird</div>
        <button class="close" type="button" aria-label="Close the reader">×</button>
      </div>
      <div class="row">
        <button type="button" data-act="skip" data-value="-1" aria-label="Previous part">⏮</button>
        <button type="button" class="primary" data-act="toggle" aria-label="Play or pause">Play</button>
        <button type="button" data-act="skip" data-value="1" aria-label="Next part">⏭</button>
        <select data-act="rate" aria-label="Speed">
          ${SPEEDS.map((s) => `<option value="${s}">${s}×</option>`).join('')}
        </select>
      </div>
      <div class="status" aria-live="polite"></div>
      <div class="foot">
        <a class="brand" href="https://www.lazybird.app/?utm_source=chrome-extension" target="_blank" rel="noopener">Lazy<span>bird</span></a>
      </div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = (sel) => root.querySelector(sel);
  const card = $('.card');
  const title = $('.title');
  const toggle = $('[data-act="toggle"]');
  const rate = $('[data-act="rate"]');
  const status = $('.status');
  let current = { status: 'idle' };

  function send(action, value) {
    chrome.runtime.sendMessage({ type: 'lb-control', action, value }).catch(() => {});
  }

  function showStatus(text, isError = false, link = null) {
    status.className = 'status' + (isError ? ' error' : '');
    status.textContent = text;
    if (link) {
      status.append(' ');
      const a = document.createElement('a');
      a.href = link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = link.includes('pricing') ? 'See plans' : 'Open Lazybird';
      status.append(a);
    }
  }

  function render(state) {
    current = state;
    if (state.title) title.textContent = state.title;
    if (state.rate && rate.value !== String(state.rate)) rate.value = String(state.rate);
    const part = state.total ? `part ${state.index + 1} of ${state.total}` : '';
    switch (state.status) {
      case 'loading':
        toggle.textContent = 'Pause';
        showStatus(`Making audio, ${part}…`);
        break;
      case 'playing':
        toggle.textContent = 'Pause';
        showStatus(`Reading, ${part}`);
        break;
      case 'paused':
        toggle.textContent = 'Play';
        showStatus(`Paused, ${part}`);
        break;
      case 'done':
        toggle.textContent = 'Play';
        showStatus('Finished reading.');
        break;
      case 'error':
        toggle.textContent = 'Play';
        showStatus(state.message || 'Something went wrong.', true, state.url || null);
        break;
      default:
        toggle.textContent = 'Play';
        showStatus('');
    }
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button && button.classList.contains('close')) {
      send('stop');
      remove();
      return;
    }
    if (button && button.dataset.act === 'toggle') send('toggle');
    if (button && button.dataset.act === 'skip') send('skip', Number(button.dataset.value));
  });
  rate.addEventListener('change', () => send('rate', Number(rate.value)));

  // Drag by the header. Pointer capture keeps the move smooth over the page.
  let drag = null;
  $('.head').addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    const rect = host.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    $('.head').setPointerCapture(event.pointerId);
  });
  $('.head').addEventListener('pointermove', (event) => {
    if (!drag) return;
    const maxX = window.innerWidth - card.offsetWidth;
    const maxY = window.innerHeight - card.offsetHeight;
    host.style.left = Math.min(Math.max(0, event.clientX - drag.dx), Math.max(0, maxX)) + 'px';
    host.style.top = Math.min(Math.max(0, event.clientY - drag.dy), Math.max(0, maxY)) + 'px';
  });
  $('.head').addEventListener('pointerup', () => {
    drag = null;
  });

  function show() {
    host.style.display = '';
  }

  function onMessage(msg) {
    if (!msg) return;
    if (msg.type === 'lb-show') show();
    if (msg.type === 'lb-state') render(msg.state);
    if (msg.type === 'lb-error') {
      show();
      showStatus(msg.message, true);
    }
  }

  function remove() {
    chrome.runtime.onMessage.removeListener(onMessage);
    host.remove();
    delete window.__lazybirdPlayer;
  }

  chrome.runtime.onMessage.addListener(onMessage);

  window.__lazybirdPlayer = { show, remove, state: () => current };
  show();
})();
