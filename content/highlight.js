// Word and sentence highlight for the page and for the PDF reader. A classic script (no modules), so
// the page player and the reader page can both load it. The highlight never changes the page DOM: it
// adds CSS Custom Highlight ranges (CSS.highlights) over the text nodes, and a constructable stylesheet
// holds the ::highlight colours. Browsers without CSS.highlights get no highlight; the player's status
// line still says what is read.
(() => {
  if (window.lbHighlight) return;

  const WORD = 'lb-word';
  const SENTENCE = 'lb-sentence';
  const SENTENCE_RE = /[^.!?]+[.!?]+["'”’)\]]*\s*|[^.!?]+$/g;
  let styled = false;
  let cache = null; // { root, part, text, map, cursor }

  function ensureStyle() {
    if (styled) return;
    styled = true;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        ::highlight(${SENTENCE}) { background-color: rgba(249, 128, 3, 0.18); }
        ::highlight(${WORD}) { background-color: #F98003; color: #0B122C; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch (err) {
      // No constructable stylesheets: the highlight keeps the browser's default colours.
    }
  }

  /** The visible text of `root` with whitespace collapsed, and where each character sits in the DOM. */
  function indexText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || parent.closest('script, style, noscript, [data-lazybird-player]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let text = '';
    const map = [];
    let lastSpace = true;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue;
      for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (/\s/.test(ch)) {
          if (lastSpace) continue;
          text += ' ';
          lastSpace = true;
        } else {
          text += ch;
          lastSpace = false;
        }
        map.push([node, i]);
      }
    }
    return { text, map };
  }

  /** A DOM range from `start` to `end` offsets of the indexed text. */
  function rangeOf(index, start, end) {
    const [startNode, startOffset] = index.map[start];
    const [endNode, endOffset] = index.map[end - 1];
    const range = new Range();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset + 1);
    return range;
  }

  /** Finds where the part's text sits in the page, starting from where the previous part ended. */
  function locate(part, text, root) {
    if (!cache || cache.root !== root || cache.part !== part) {
      const index = indexText(root);
      const start = cache && cache.root === root ? cache.cursor : 0;
      const probe = text.slice(0, 60);
      let at = index.text.indexOf(probe, start);
      if (at < 0 && text.length > 25) at = index.text.indexOf(text.slice(0, 25), start);
      if (at < 0) return null;
      cache = { root, part, text, index, base: at, cursor: at + text.length };
    }
    return cache;
  }

  /** Highlights the word being said (strong) and its sentence (soft), and keeps the word in view. */
  function apply(highlight, root = document.body) {
    if (!highlight || !window.CSS || !CSS.highlights || typeof Highlight === 'undefined') return false;
    const { part, text, words, word } = highlight;
    if (!text || !words || !words.length) return false;
    const found = locate(part, text, root);
    if (!found || word < 0) return false;
    ensureStyle();

    // Each word's offset in the part's text, found in order.
    let pos = 0;
    const spans = words.map((w) => {
      const at = text.indexOf(w.text, pos);
      if (at < 0) return null;
      pos = at + w.text.length;
      return [at, pos];
    });
    const current = spans[word];
    if (!current) return false;

    let sentence = [0, text.length];
    for (const match of text.matchAll(SENTENCE_RE)) {
      if (current[0] >= match.index && current[0] < match.index + match[0].length) {
        sentence = [match.index, match.index + match[0].length];
        break;
      }
    }

    const base = found.base;
    const wordRange = rangeOf(found.index, base + current[0], base + current[1]);
    const sentenceRange = rangeOf(found.index, base + sentence[0], base + Math.max(sentence[0] + 1, sentence[1]));
    CSS.highlights.set(SENTENCE, new Highlight(sentenceRange));
    CSS.highlights.set(WORD, new Highlight(wordRange));
    keepVisible(wordRange);
    return true;
  }

  /** Scrolls the page only when the word has left the middle of the screen. */
  function keepVisible(range) {
    const rect = range.getBoundingClientRect();
    if (!rect.height) return;
    const top = 90;
    const bottom = window.innerHeight - 90;
    if (rect.top < top || rect.bottom > bottom) {
      const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function clear() {
    if (window.CSS && CSS.highlights) {
      CSS.highlights.delete(WORD);
      CSS.highlights.delete(SENTENCE);
    }
    cache = null;
  }

  window.lbHighlight = { apply, clear };
})();
