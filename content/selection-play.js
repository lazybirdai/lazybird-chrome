// A small Listen pill next to a text selection. Shared by the mini player (injected on demand, so it
// only runs on tabs Lazybird has already been used on) and the PDF reader page. Lives in a Shadow DOM
// so page CSS can't restyle it. Clicking reads the selection through onPlay.

(() => {
  if (window.lbSelectionPlay) return;

  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14"><path d="M8 5.5v13l10-6.5z" fill="currentColor"/></svg>';
  const MIN_CHARS = 3;
  const GAP = 10;

  let host = null;
  let pill = null;
  let onPlay = null;
  let timer = 0;
  let frame = 0;

  function build() {
    host = document.createElement('div');
    host.setAttribute('data-lazybird-selection', '');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; left: 0; top: 0; display: none;';
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      .pill {
        font: 700 14px/1 "DM Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
        display: inline-flex; align-items: center; gap: 7px; height: 36px; padding: 0 16px 0 12px;
        border: 0; border-radius: 999px; background: #F98003; color: #0B122C; cursor: pointer;
        box-shadow: 0 6px 18px rgba(28, 40, 80, 0.28);
      }
      .pill:hover { background: #FF9A2E; }
      .pill:focus-visible { outline: 3px solid #F6DFC9; outline-offset: 2px; }
    `);
    root.adoptedStyleSheets = [sheet];
    pill = document.createElement('button');
    pill.className = 'pill';
    pill.type = 'button';
    pill.setAttribute('aria-label', 'Listen to the selection');
    pill.innerHTML = `${PLAY}<span>Listen</span>`;
    // Keep the selection when the pill is pressed.
    pill.addEventListener('mousedown', (event) => event.preventDefault());
    pill.addEventListener('click', () => {
      const text = selectedText();
      hide();
      if (text && onPlay) onPlay(text);
    });
    root.append(pill);
    document.documentElement.append(host);
  }

  function selectedText() {
    const sel = window.getSelection();
    return sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
  }

  function hide() {
    if (host) host.style.display = 'none';
  }

  /** Places the pill above the selection (below it when there is no room above). */
  function place() {
    frame = 0;
    const text = selectedText();
    if (text.length < MIN_CHARS) return hide();
    const range = window.getSelection().getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return hide();
    if (!host) build();
    host.style.display = '';
    const width = pill.offsetWidth || 96;
    const height = pill.offsetHeight || 36;
    let top = rect.top - height - GAP;
    if (top < 8) top = rect.bottom + GAP;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 8);
    host.style.left = `${left}px`;
    host.style.top = `${Math.min(Math.max(8, top), window.innerHeight - height - 8)}px`;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(place, 120);
  }

  function install(handler) {
    onPlay = handler;
    document.addEventListener('selectionchange', () => {
      if (!selectedText()) return hide();
      schedule();
    });
    // Keep the pill on the selection while the page scrolls.
    window.addEventListener('scroll', () => {
      if (!host || host.style.display === 'none' || frame) return;
      frame = requestAnimationFrame(place);
    }, { passive: true, capture: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('mousedown', (event) => {
      if (host && event.target !== host) hide();
    }, true);
  }

  /** Removes the pill (the mini player does this when it is removed). */
  function remove() {
    clearTimeout(timer);
    if (host) host.remove();
    host = null;
    pill = null;
    onPlay = null;
  }

  window.lbSelectionPlay = { install, remove, hide };
})();
