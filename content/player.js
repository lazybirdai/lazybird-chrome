// Mini player injected on demand (chrome.scripting). Lives in a Shadow DOM so
// page CSS can't restyle it. It only sends controls and draws the state the
// background worker relays; the audio itself plays in the offscreen document.
// Strict-CSP pages: styles go in as a constructable stylesheet, the font is
// loaded with the FontFace API, and every icon is inline SVG.

(() => {
  if (window.__lazybirdPlayer) {
    window.__lazybirdPlayer.show();
    return;
  }

  const SPEEDS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
  const LOGO = `<svg viewBox="0 0 224 224" aria-hidden="true"><path fill="#FCF5EE" d="M77 78C77 98.99 94.01 116 115 116C135.99 116 153 98.99 153 78C153 57.01 135.99 40 115 40C94.01 40 77 57.01 77 78Z"/><path fill="#F63912" d="M55 78C55 62.09 61.32 46.83 72.57 35.57C83.83 24.32 99.09 18 115 18C130.91 18 146.17 24.32 157.43 35.57C168.68 46.83 175 62.09 175 78V116C125.29 116 85 156.29 85 206H55C55 147.95 96.23 99.52 151 88.4V78C151 68.45 147.21 59.3 140.46 52.54C133.71 45.79 124.55 42 115 42C105.45 42 96.29 45.79 89.54 52.54C82.79 59.3 79 68.45 79 78Z"/><path fill="#F98003" d="M9.35 84.64C11.4 76.99 15.67 70.13 21.62 64.92C27.56 59.7 34.92 56.36 42.77 55.33C50.61 54.3 58.59 55.62 65.68 59.11C72.78 62.61 78.68 68.14 82.63 74.99C86.59 81.84 88.42 89.71 87.9 97.61C87.39 105.5 84.54 113.06 79.72 119.34C74.91 125.62 68.34 130.32 60.85 132.87C53.36 135.41 45.28 135.67 37.64 133.63L47.99 94.99ZM107 206C107 168.44 137.44 138 175 138V168C154.01 168 137 185.01 137 206ZM115 18H215C215 31.25 204.26 42 191 42H139C125.75 42 115 31.25 115 18Z"/><path fill="#3F3F45" d="M96.36 79.65C99.11 69.4 105.81 60.66 115 55.36C124.19 50.06 135.11 48.62 145.35 51.36C155.6 54.11 164.34 60.81 169.64 70C173.13 76.05 174.95 82.84 175 89.7V90.3C174.97 93.67 174.52 97.05 173.64 100.35L150.46 94.14C151.55 90.04 150.98 85.68 148.86 82C146.74 78.33 143.24 75.64 139.14 74.55C135.04 73.45 130.68 74.02 127 76.14C123.33 78.27 120.64 81.76 119.55 85.86Z"/></svg>`;
  const ICON = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2.2v14H6zM19 5.5v13L9.5 12z" fill="currentColor"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.8 5h2.2v14h-2.2zM5 5.5v13l9.5-6.5z" fill="currentColor"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  };

  const host = document.createElement('div');
  host.setAttribute('data-lazybird-player', '');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; right: 20px; bottom: 20px;';
  const root = host.attachShadow({ mode: 'closed' });

  // The brand font ships in the extension. Loading it with the FontFace API keeps it working
  // on pages whose CSP blocks stylesheets from other origins; if it fails, system-ui is used.
  try {
    const face = new FontFace('Lazybird DM Sans', `url(${chrome.runtime.getURL('fonts/dm-sans.woff2')})`, { weight: '100 1000' });
    document.fonts.add(face);
    face.load().catch(() => {});
  } catch (err) {
    // no font: the fallback stack below applies
  }

  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
  :host { all: initial; }
  * { box-sizing: border-box; }
  .card {
    width: 300px; padding: 14px 14px 12px; border-radius: 18px; position: relative;
    font: 14px/1.4 "Lazybird DM Sans", "DM Sans", "Noto Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
    color: #fff; background: #0B122C;
    box-shadow: 0 22px 48px -12px rgba(11, 18, 44, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.06) inset;
  }
  .head { display: flex; align-items: center; gap: 10px; cursor: move; user-select: none; }
  .logo { width: 26px; height: 26px; flex: none; }
  .logo svg { width: 100%; height: 100%; display: block; }
  .meta { flex: 1; min-width: 0; }
  .title { font-weight: 700; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status { font-size: 12px; color: rgba(255, 255, 255, 0.68); margin-top: 1px; min-height: 1.2em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .status.error { color: #FFB59B; white-space: normal; }
  .status a { color: #FFD2A8; font-weight: 600; }
  button {
    font: inherit; color: #fff; border: 0; padding: 0; cursor: pointer; background: none;
    display: inline-grid; place-items: center; box-sizing: border-box;
  }
  button svg { width: 18px; height: 18px; display: block; }
  button:focus-visible { outline: 3px solid rgba(249, 128, 3, 0.7); outline-offset: 2px; }
  .close { width: 28px; height: 28px; border-radius: 50%; color: rgba(255, 255, 255, 0.75); flex: none; }
  .close:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
  .close svg { width: 14px; height: 14px; }
  .track { margin: 12px 0 10px; height: 4px; border-radius: 999px; background: rgba(255, 255, 255, 0.16); overflow: hidden; }
  .fill { height: 100%; width: 0%; border-radius: 999px; background: linear-gradient(90deg, #F63912, #F98003); transition: width .4s ease; }
  .controls { display: flex; align-items: center; gap: 12px; }
  .skip { width: 34px; height: 34px; border-radius: 50%; color: rgba(255, 255, 255, 0.9); }
  .skip:hover { background: rgba(255, 255, 255, 0.12); }
  .play {
    width: 48px; height: 48px; border-radius: 50%; flex: none;
    background: linear-gradient(135deg, #F63912, #F98003); box-shadow: 0 6px 16px -4px rgba(246, 57, 18, 0.6);
  }
  .play:hover { filter: brightness(1.06); }
  .play svg { width: 20px; height: 20px; }
  .play .i-pause { display: none; }
  .card.playing .play .i-play { display: none; }
  .card.playing .play .i-pause { display: block; }
  .rate {
    margin-left: auto; height: 30px; padding: 0 12px; border-radius: 999px;
    font-size: 13px; font-weight: 700; color: #FFD2A8; background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.16); min-width: 58px;
  }
  .rate:hover { background: rgba(255, 255, 255, 0.18); }
  .upsell {
    margin-top: 12px; padding: 12px; border-radius: 14px; background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
  }
  .upsell h3 { margin: 0; font-size: 14px; font-weight: 700; color: #fff; }
  .upsell p { margin: 4px 0 10px; font-size: 12px; color: rgba(255, 255, 255, 0.72); }
  .upsell a {
    display: inline-block; padding: 7px 14px; border-radius: 999px; text-decoration: none;
    font-size: 13px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #F63912, #F98003);
  }
  .foot { margin-top: 10px; font-size: 11px; color: rgba(255, 255, 255, 0.45); }
  .foot a { color: rgba(255, 255, 255, 0.6); text-decoration: none; }
  .foot a:hover { color: #fff; }
  [hidden] { display: none !important; }
  `);
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = `
    <div class="card" role="region" aria-label="Lazybird reader">
      <div class="head">
        <div class="logo">${LOGO}</div>
        <div class="meta">
          <div class="title">Lazybird</div>
          <div class="status" aria-live="polite"></div>
        </div>
        <button class="close" type="button" aria-label="Close the reader">${ICON.close}</button>
      </div>
      <div class="track"><div class="fill"></div></div>
      <div class="controls">
        <button type="button" class="skip" data-act="skip" data-value="-1" aria-label="Previous part">${ICON.prev}</button>
        <button type="button" class="play" data-act="toggle" aria-label="Play or pause">
          <span class="i-play">${ICON.play}</span><span class="i-pause">${ICON.pause}</span>
        </button>
        <button type="button" class="skip" data-act="skip" data-value="1" aria-label="Next part">${ICON.next}</button>
        <button type="button" class="rate" data-act="rate" aria-label="Playback speed">1×</button>
      </div>
      <div class="upsell" hidden></div>
    </div>`;
  document.documentElement.appendChild(host);

  const $ = (sel) => root.querySelector(sel);
  const card = $('.card');
  const title = $('.title');
  const status = $('.status');
  const fill = $('.fill');
  const rate = $('.rate');
  let current = { status: 'idle' };

  const fmtRate = (value) => `${value}×`;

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
      a.textContent = link.includes('plan=reader') ? 'See plans' : 'Open Lazybird';
      status.append(a);
    }
  }

  // Out of free listening time or credits: a friendly card with the Reader plans, in brand style.
  function showUpsell(state) {
    const box = $('.upsell');
    const plans = state.code === 'credits' || state.code === 'listening';
    box.hidden = !plans;
    box.textContent = '';
    if (!plans) return;
    const title = document.createElement('h3');
    title.textContent = state.code === 'listening' ? "You've used your free listening time." : "You've used your free credits.";
    const body = document.createElement('p');
    body.textContent = 'Keep listening with premium voices.';
    const link = document.createElement('a');
    link.href = state.url || '';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'See plans';
    box.append(title, body, link);
  }

  function render(state) {
    current = state;
    if (state.title) title.textContent = state.title;
    if (state.rate) rate.textContent = fmtRate(state.rate);
    const part = state.total ? `part ${state.index + 1} of ${state.total}` : '';
    card.classList.toggle('playing', state.status === 'loading' || state.status === 'playing' || state.status === 'preparing');
    // Progress by part: the part being read counts as reached, so the bar moves as parts change.
    const share = state.total ? Math.min(1, (state.index + (state.status === 'done' ? 1 : 0.5)) / state.total) : 0;
    fill.style.width = `${Math.round(share * 100)}%`;
    switch (state.status) {
      case 'preparing':
        showStatus('Preparing your audio…');
        break;
      case 'loading':
        showStatus(`Making audio, ${part}…`);
        break;
      case 'playing':
        showStatus(`Reading, ${part}`);
        break;
      case 'paused':
        showStatus(`Paused, ${part}`);
        break;
      case 'done':
        fill.style.width = '100%';
        showStatus('Finished reading.');
        break;
      case 'error':
        showStatus(state.message || 'Something went wrong.', true, state.url || null);
        showUpsell(state);
        break;
      default:
        showStatus('');
    }
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.classList.contains('close')) {
      send('stop');
      remove();
      return;
    }
    if (button.dataset.act === 'toggle') send('toggle');
    if (button.dataset.act === 'skip') send('skip', Number(button.dataset.value));
    if (button.dataset.act === 'rate') {
      // Cycles through the speeds; the chip shows the new one straight away.
      const index = SPEEDS.indexOf(Number(current.rate) || 1);
      const next = SPEEDS[(index + 1) % SPEEDS.length];
      rate.textContent = fmtRate(next);
      send('rate', next);
    }
  });

  // Drag by the header. Pointer capture keeps the move smooth over the page.
  let drag = null;
  const head = $('.head');
  head.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    const rect = host.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    head.setPointerCapture(event.pointerId);
  });
  head.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const maxX = window.innerWidth - card.offsetWidth;
    const maxY = window.innerHeight - card.offsetHeight;
    host.style.left = Math.min(Math.max(0, event.clientX - drag.dx), Math.max(0, maxX)) + 'px';
    host.style.top = Math.min(Math.max(0, event.clientY - drag.dy), Math.max(0, maxY)) + 'px';
  });
  head.addEventListener('pointerup', () => {
    drag = null;
  });

  function show() {
    host.style.display = '';
  }

  function onMessage(msg) {
    if (!msg) return;
    if (msg.type === 'lb-show') show();
    if (msg.type === 'lb-state') {
      render(msg.state);
      // The word being said, in the page. Cleared when the read stops, ends or fails.
      if (window.lbHighlight) {
        if (msg.state.highlight && ['loading', 'playing', 'paused'].includes(msg.state.status)) {
          window.lbHighlight.apply(msg.state.highlight);
        } else {
          window.lbHighlight.clear();
        }
      }
    }
    if (msg.type === 'lb-error') {
      show();
      showStatus(msg.message, true);
    }
  }

  function remove() {
    if (window.lbHighlight) window.lbHighlight.clear();
    if (window.lbSelectionPlay) window.lbSelectionPlay.remove();
    chrome.runtime.onMessage.removeListener(onMessage);
    host.remove();
    delete window.__lazybirdPlayer;
  }

  chrome.runtime.onMessage.addListener(onMessage);

  window.__lazybirdPlayer = { show, remove, state: () => current };
  show();

  // The Listen pill next to a selection, on this tab from now on (the player is injected here).
  if (window.lbSelectionPlay) {
    window.lbSelectionPlay.install((text) => {
      chrome.runtime.sendMessage({ type: 'lb-read-selection', text, title: document.title }).catch(() => {});
    });
  }
})();
