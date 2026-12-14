// Reading through Lazybird's listening path: the calls the mobile reader makes, sent with an API key.
// Each page or selection becomes a listen document in the account's library. Its speech is billed as
// listening time (Free accounts get 3 hours in total), not as voiceover characters, and it comes with
// the word timings the highlight needs. The MP3 download still uses /v2/generate-speech (api.js).

import { LazybirdError, READER_CHECKOUT_URL } from './api.js';

export const RPC_URL = 'https://api.lazybird.app/jsonrpc';
const POLL_MS = 300;
const IMPORT_TIMEOUT_MS = 120000;
const TAKE_TIMEOUT_MS = 120000;

/** An error from a JSON-RPC call, with the message and code the people using the extension can act on. */
export function rpcError(status, data) {
  const code = (data && data.code) || '';
  const raw = (data && (data.message || (typeof data.error === 'string' ? data.error : ''))) || '';
  const message = String(raw).replace(/^(Entitlement Error|Authorization Error|Invalid Input|Rate Limit Error):\s*/, '');
  if (code === 'listening_limit') {
    return new LazybirdError(status, "You've used your free listening time. Keep listening with Reader.", 'listening');
  }
  if (code === 'chars_consumed_limit') {
    return new LazybirdError(status, "You're out of credits for this plan.", 'credits');
  }
  if (status === 401) return new LazybirdError(status, "Lazybird doesn't accept this API key. Sign in again.", 'signin');
  if (status === 429) return new LazybirdError(status, 'Too many requests at once. Wait a moment and try again.', 'rate');
  if (status >= 500) return new LazybirdError(status, 'Lazybird had a problem making the audio. Try again in a moment.', 'server');
  return new LazybirdError(status, message || `Lazybird returned an error (${status}).`, '');
}

/** One JSON-RPC call. Resolves to the call's `result`. */
export async function rpc(apiKey, method, input, signal) {
  let response;
  try {
    response = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method, input }),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new LazybirdError(0, "Couldn't reach Lazybird. Check your connection and try again.", 'network');
  }
  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }
  if (response.ok && data && 'result' in data) return data.result;
  throw rpcError(response.status, data);
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    }
  });

/** Makes this device the one the account listens on ("Play here"). */
export function claimListening(apiKey, deviceId, signal) {
  return rpc(apiKey, 'claimListening', { deviceId }, signal);
}

/** Starts a listen document from pasted text and returns its project id. Its import runs on the server. */
export async function createDocument(apiKey, { title, text, voiceId }, signal) {
  const result = await rpc(apiKey, 'createListenProject', { kind: 'paste', title, text, voiceId }, signal);
  return result.project.id;
}

export async function getProject(apiKey, projectId, signal) {
  const result = await rpc(apiKey, 'getProject', { id: projectId }, signal);
  return result.project;
}

/**
 * Waits until block `index` exists (the import makes blocks as it goes), or the import is complete.
 * Returns { block, blocks, complete }: block is null when the document has no block at that index.
 * The first audio does not wait for the whole import: the import runs on while parts are played.
 */
export async function waitForBlock(apiKey, projectId, index, { signal, onTick } = {}) {
  const t0 = Date.now();
  for (;;) {
    const project = await getProject(apiKey, projectId, signal);
    const state = project.listen && project.listen.import;
    if (state === 'failed') throw new LazybirdError(0, "Lazybird couldn't read this text. Try again.", '');
    const blocks = scriptBlocks(project);
    const complete = state === 'complete' || (state !== 'running' && state !== 'uploading');
    if (blocks.length > index) return { block: blocks[index], blocks, complete };
    if (complete) return { block: null, blocks, complete: true };
    if (Date.now() - t0 > IMPORT_TIMEOUT_MS) throw new LazybirdError(0, 'This is taking too long. Try again.', '');
    if (onTick) onTick();
    await sleep(POLL_MS, signal);
  }
}

/** The document's speech blocks, in reading order. */
export function scriptBlocks(project) {
  return ((project && project.data && project.data.blocks) || []).filter((block) => block.type === 'script');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** The words a block says, from its SSML: tags dropped, pauses become spaces, entities decoded. */
export function blockText(block) {
  return String(block.ssml || '')
    .replace(/<break[^>]*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
      if (name[0] === '#') {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[name.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Asks the server to make speech for some blocks. The version is read first, so the request is made on
 * the document as it is now; a version clash is tried again once more.
 */
export async function requestSpeech(apiKey, { deviceId, projectId, blockIds, playBlockIds = [] }, signal) {
  for (let attempt = 0; ; attempt++) {
    const project = await getProject(apiKey, projectId, signal);
    try {
      return await rpc(apiKey, 'generateSpeech', {
        projectId,
        baseVersion: project.version,
        opId: 'lb-' + Math.random().toString(36).slice(2, 12),
        op: null,
        blockIds,
        playBlockIds,
        deviceId,
      }, signal);
    } catch (err) {
      const clash = err.status === 409 || /version|conflict/i.test(err.message || '');
      if (!clash || attempt >= 2) throw err;
    }
  }
}

/** The take of one block: its MP3 as a data URL and its word timings in seconds. Empty when not made. */
export async function fetchTake(apiKey, { deviceId, projectId, block }, signal) {
  const result = await rpc(apiKey, 'getBlockSpeech', {
    projectId,
    blockId: block.id,
    contentHash: block.contentHash,
    deviceId,
  }, signal);
  return { audioUrl: result.audioUrl || '', words: Array.isArray(result.words) ? result.words : [] };
}

/** Polls until the block's take is ready. Throws when the server failed to make it. */
export async function waitForReady(apiKey, projectId, blockId, { signal } = {}) {
  const t0 = Date.now();
  for (;;) {
    const project = await getProject(apiKey, projectId, signal);
    const block = scriptBlocks(project).find((candidate) => candidate.id === blockId);
    if (block && block.status === 'ready') return block;
    if (block && block.status === 'failed') {
      throw new LazybirdError(0, 'Lazybird had a problem making the audio. Try again in a moment.', 'server');
    }
    if (Date.now() - t0 > TAKE_TIMEOUT_MS) throw new LazybirdError(0, 'The audio is taking too long. Try again.', '');
    await sleep(POLL_MS, signal);
  }
}

/**
 * The audio and word timings of one block, making it first when it isn't ready. Returns
 * { url, words, text } where url is a blob URL the audio element can play.
 */
export async function takeOf(apiKey, { deviceId, projectId, block }, signal) {
  // A block with no content hash has no take yet: make it before asking for the take.
  let take = block.contentHash ? await fetchTake(apiKey, { deviceId, projectId, block }, signal) : { audioUrl: '', words: [] };
  if (!take.audioUrl) {
    await requestSpeech(apiKey, { deviceId, projectId, blockIds: [block.id], playBlockIds: [block.id] }, signal);
    const ready = await waitForReady(apiKey, projectId, block.id, { signal });
    take = await fetchTake(apiKey, { deviceId, projectId, block: ready }, signal);
  }
  if (!take.audioUrl) throw new LazybirdError(0, 'The audio for this part is missing. Try again.', '');
  const blob = await (await fetch(take.audioUrl, { signal })).blob();
  return { blob, words: take.words };
}

export { READER_CHECKOUT_URL };
