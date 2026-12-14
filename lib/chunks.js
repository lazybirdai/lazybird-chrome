// Splits text into speakable chunks. The first chunk is short so audio starts
// quickly; later chunks grow up to MAX_CHARS, like the Google Docs add-on.

export const FIRST_CHUNK_CHARS = 200;
export const MAX_CHARS = 1000;

/** Splits one paragraph into sentences; a sentence longer than `max` is cut at spaces. */
function sentencesOf(paragraph, max) {
  const sentences = paragraph.match(/[^.!?]+[.!?]+["'”’)\]]*|[^.!?]+$/g) || [paragraph];
  const out = [];
  for (const raw of sentences) {
    let rest = raw.trim();
    while (rest.length > max) {
      let cut = rest.lastIndexOf(' ', max);
      if (cut <= 0) cut = max;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/**
 * @param {string} text plain text, paragraphs separated by newlines
 * @returns {string[]} chunks, in reading order
 */
export function splitIntoChunks(text) {
  const pieces = []; // { text, endsParagraph }
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  paragraphs.forEach((paragraph, i) => {
    const sentences = sentencesOf(paragraph, MAX_CHARS);
    sentences.forEach((s, j) => {
      pieces.push({ text: s, endsParagraph: j === sentences.length - 1 && i < paragraphs.length - 1 });
    });
  });

  const chunks = [];
  let current = '';
  let currentEndsParagraph = false;
  let limit = FIRST_CHUNK_CHARS;
  for (const piece of pieces) {
    const joiner = current ? (currentEndsParagraph ? '\n' : ' ') : '';
    if (current && current.length + joiner.length + piece.text.length > limit) {
      chunks.push(current);
      limit = Math.min(limit * 2, MAX_CHARS);
      current = piece.text;
    } else {
      current = current + joiner + piece.text;
    }
    currentEndsParagraph = piece.endsParagraph;
  }
  if (current) chunks.push(current);
  return chunks;
}
