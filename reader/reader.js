// PDF reader page (an extension page). The PDF is fetched here with the site's optional host access
// (asked from the popup), its text read with the bundled pdf.js, shown as paragraphs, and read aloud
// through the same listening path as web pages. The word highlight is the shared content/highlight.js.
import * as pdfjsLib from '../lib/pdfjs/pdf.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdfjs/pdf.worker.mjs');

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SRC = params.get('url') || '';
const LIMIT = Number(params.get('paragraphs')) || 0; // reads only the first N paragraphs (used by the tests)
const SPEEDS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3];
let paragraphs = [];
let title = 'PDF';
let speed = 1;
let playing = false;

function fail(message) {
  $('error').textContent = message;
  $('error').hidden = false;
  $('status').textContent = '';
}

/** The lines of one page, from its text items. */
function linesOf(content) {
  const lines = [];
  let line = '';
  for (const item of content.items) {
    if (typeof item.str !== 'string') continue;
    if (line && item.str && !line.endsWith(' ') && !item.str.startsWith(' ')) line += ' ';
    line += item.str;
    if (item.hasEOL) {
      lines.push(line);
      line = '';
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Lines to paragraphs: joins hyphenated words, breaks after sentence ends, drops the references. */
export function paragraphsOf(lines) {
  const out = [];
  let current = '';
  for (const raw of lines) {
    if (/^(references|bibliography)$/i.test(raw)) break;
    if (current.endsWith('-') && /^[a-z]/.test(raw)) {
      current = current.slice(0, -1) + raw;
      continue;
    }
    current = current ? current + ' ' + raw : raw;
    if (/[.!?]["”’)\]]?$/.test(raw) && current.length > 60) {
      out.push(current);
      current = '';
    }
  }
  if (current) out.push(current);
  return out.filter((p) => p.length > 30);
}

function render() {
  const article = $('article');
  article.textContent = '';
  for (const text of paragraphs) {
    const p = document.createElement('p');
    p.textContent = text;
    article.append(p);
  }
}

async function load() {
  if (!/^https?:\/\//.test(SRC)) throw new Error('This PDF link is not supported.');
  const response = await fetch(SRC);
  if (!response.ok) throw new Error(`Couldn't open this PDF (HTTP ${response.status}).`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (String.fromCharCode(...data.slice(0, 5)) !== '%PDF-') throw new Error("This link doesn't point to a PDF.");
  const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
  const meta = await pdf.getMetadata().catch(() => null);
  const lines = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    lines.push(...linesOf(await page.getTextContent()));
  }
  paragraphs = paragraphsOf(lines);
  if (LIMIT) paragraphs = paragraphs.slice(0, LIMIT);
  if (!paragraphs.length) throw new Error('No text found in this PDF. It may be a scan.');
  const metaTitle = meta && meta.info && typeof meta.info.Title === 'string' ? meta.info.Title.trim() : '';
  title = metaTitle || decodeURIComponent(SRC.split('/').pop() || 'PDF').replace(/\.pdf$/i, '');
  $('title').textContent = title;
  document.title = title + ' · Lazybird';
  render();
  $('read').disabled = false;
  $('status').textContent = `${paragraphs.length} paragraph${paragraphs.length === 1 ? '' : 's'} ready`;
}

function showState(state) {
  if (!state) return;
  playing = state.status === 'playing' || state.status === 'loading' || state.status === 'preparing';
  $('read').textContent = playing ? 'Pause' : state.status === 'paused' ? 'Resume' : 'Read aloud';
  const part = state.total ? `part ${state.index + 1} of ${state.total}` : '';
  const labels = {
    preparing: 'Preparing your audio…',
    loading: `Making audio, ${part}…`,
    playing: `Reading, ${part}`,
    paused: `Paused, ${part}`,
    done: 'Finished reading.',
  };
  if (state.status === 'error') {
    fail(state.message || 'Something went wrong.');
  } else if (labels[state.status]) {
    $('status').textContent = labels[state.status];
    $('error').hidden = true;
  }
  if (state.rate && state.rate !== speed) {
    speed = state.rate;
    $('speed').textContent = `${speed}×`;
  }
  if (state.highlight && ['loading', 'playing', 'paused'].includes(state.status)) {
    window.lbHighlight.apply(state.highlight, $('article'));
  } else {
    window.lbHighlight.clear();
  }
}

$('read').addEventListener('click', () => {
  if (playing || $('read').textContent === 'Resume') {
    chrome.runtime.sendMessage({ type: 'lb-control', action: 'toggle' }).catch(() => {});
    return;
  }
  $('error').hidden = true;
  $('status').textContent = 'Preparing your audio…';
  chrome.runtime.sendMessage({ type: 'lb-read-text', text: paragraphs.join('\n'), title }, (response) => {
    if (chrome.runtime.lastError || !response || !response.ok) {
      fail((response && response.error) || 'Lazybird did not answer. Try again.');
    }
  });
});

$('speed').addEventListener('click', () => {
  const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  speed = next;
  $('speed').textContent = `${speed}×`;
  chrome.runtime.sendMessage({ type: 'lb-control', action: 'rate', value: speed }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'lb-state') showState(msg.state);
});

load().catch((err) => fail(err.message || 'Something went wrong while opening the PDF.'));

// The Listen pill next to a selection in the PDF text (the same reading path as Read aloud).
window.lbSelectionPlay.install((text) => {
  chrome.runtime.sendMessage({ type: 'lb-read-text', text, title }).catch(() => {});
});
