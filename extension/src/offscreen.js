// Offscreen document: captures the tab, mixes the microphone, records with
// MediaRecorder and streams chunks to OPFS. Only chrome.runtime messaging is
// available here; the service worker does all other chrome.* work.
//
// Globals are acceptable here: this document lives for the whole recording.

import {
  AUDIO_BITS_PER_SECOND,
  MIME_TYPES,
  PROGRESS_INTERVAL_MS,
  SLOW_VIDEO_FPS,
  SLOW_VIDEO_MS,
  TARGET,
  INDEX_TIMEOUT_MS,
  TIMESLICE_MS,
  captureSize,
  videoQuality,
} from './constants.js';
import { fixWebmDuration } from './webm-duration.js';
import { addWebmIndex } from './webm-cues.js';
import { classifyMicError, micErrorDetail, micPermissionState } from './mic-errors.js';
import { uploadAudio, redactKey } from './assemblyai.js';

let session = null; // the active recording, see startRecording()
const blobUrls = new Map(); // opfsName -> object URL waiting for download
const finishedBlobs = new Map(); // opfsName -> finished Blob held for optional upload
const activeUploads = new Map(); // opfsName -> Promise
const deferredReleases = new Map(); // opfsName -> { deleteFile: boolean }

// ---------- OPFS writer (worker) ----------

function createWriter() {
  const worker = new Worker('opfs-writer.js');
  let nextId = 1;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.ok) p.resolve(data);
    else p.reject(new Error(data.error));
  };
  const call = (msg, transfer) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...msg, id }, transfer || []);
    });
  return {
    open: (name) => call({ op: 'open', name }),
    write: (buffer) => call({ op: 'write', buffer }, [buffer]),
    close: async () => {
      try {
        await call({ op: 'close' });
      } finally {
        worker.terminate();
      }
    },
  };
}

// ---------- Recording ----------

function pickMimeType() {
  return MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

async function getTabStream(streamId, quality, size) {
  return navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
        maxWidth: size.width,
        maxHeight: size.height,
        maxFrameRate: quality.maxFrameRate,
      },
    },
  });
}

// Two attempts: with voice processing first, then plain { audio: true }
// (the processing constraints can fail on some devices).
const MIC_ATTEMPTS = [
  { name: 'processed', constraints: { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } } },
  { name: 'plain', constraints: { audio: true } },
];

/**
 * @returns {Promise<{stream: MediaStream|null, attempt: string|null,
 *   error: {kind, detail, state, attempts: string[]}|null}>}
 */
async function getMicStream() {
  const failures = [];
  let lastErr = null;
  for (const attempt of MIC_ATTEMPTS) {
    const t0 = performance.now();
    try {
      const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
      return { stream, attempt: attempt.name, error: null };
    } catch (err) {
      lastErr = err;
      failures.push(`${attempt.name}: ${micErrorDetail(err)} (${Math.round(performance.now() - t0)} ms)`);
      console.warn(`Microphone attempt "${attempt.name}" failed:`, err);
    }
  }
  const state = await micPermissionState();
  return {
    stream: null,
    attempt: null,
    error: { kind: classifyMicError(lastErr, state), detail: micErrorDetail(lastErr), state, attempts: failures },
  };
}

function sendToSw(message) {
  return chrome.runtime.sendMessage({ target: TARGET.SW, ...message }).catch(() => {});
}

async function startRecording({ streamId, includeMic, opfsName, quality: qualityName, tabPixels }) {
  if (session) throw new Error('A recording is already active');

  const quality = videoQuality(qualityName);
  const size = captureSize(quality, tabPixels);
  const tabStream = await getTabStream(streamId, quality, size);
  let micStream = null;
  let micError = null;
  let audioCtx = null;
  try {
    let micAttempt = null;
    if (includeMic) ({ stream: micStream, attempt: micAttempt, error: micError } = await getMicStream());
    audioCtx = new AudioContext();
    const session = await beginSession({ tabStream, micStream, audioCtx, opfsName, quality });
    const settings = tabStream.getVideoTracks()[0]?.getSettings() || {};
    return { ...session, micError, micAttempt, video: { width: settings.width, height: settings.height, frameRate: settings.frameRate, tabPixels: tabPixels || null } };
  } catch (err) {
    // Release the capture, or the next start fails with "active stream".
    for (const stream of [tabStream, micStream]) stream?.getTracks().forEach((t) => t.stop());
    audioCtx?.close().catch(() => {});
    throw err;
  }
}

async function beginSession({ tabStream, micStream, audioCtx, opfsName, quality }) {

  // Tab capture mutes the tab for the user. Route the tab audio back to the
  // speakers, and mix tab + microphone into one track for the recording.
  await audioCtx.resume();
  const mixed = audioCtx.createMediaStreamDestination();
  const tabSource = audioCtx.createMediaStreamSource(tabStream);
  tabSource.connect(audioCtx.destination);
  tabSource.connect(mixed);
  if (micStream) audioCtx.createMediaStreamSource(micStream).connect(mixed);

  const recordStream = new MediaStream([
    ...tabStream.getVideoTracks(),
    ...mixed.stream.getAudioTracks(),
  ]);

  const writer = createWriter();
  await writer.open(opfsName);

  const mimeType = pickMimeType();
  const recorder = new MediaRecorder(recordStream, {
    mimeType,
    videoBitsPerSecond: quality.videoBitsPerSecond,
    audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
  });

  const s = {
    opfsName,
    recorder,
    writer,
    audioCtx,
    streams: [tabStream, micStream].filter(Boolean),
    writeQueue: Promise.resolve(),
    bytes: 0,
    writeError: null,
    startedAt: 0,
    progressTimer: 0,
    finishing: null,
  };

  recorder.ondataavailable = (e) => {
    if (!e.data || e.data.size === 0) return;
    const blob = e.data;
    // Keep chunk order: each write waits for the previous one.
    s.writeQueue = s.writeQueue.then(async () => {
      try {
        const res = await writer.write(await blob.arrayBuffer());
        s.bytes = res.bytes;
      } catch (err) {
        s.writeError = err;
        console.error('Chunk write failed:', err);
        finishRecording('write-error');
      }
    });
  };
  recorder.onerror = (e) => {
    console.error('MediaRecorder error:', e.error);
    finishRecording('recorder-error');
  };

  // The tab stream ends when the tab closes or capture is stopped by Chrome.
  for (const track of tabStream.getTracks()) {
    track.addEventListener('ended', () => finishRecording('tab-ended'));
  }

  recorder.start(TIMESLICE_MS);
  s.startedAt = performance.now();
  // Frame-rate self-check with the track's own counters (no frame copies).
  // If the browser has no counters, there is no check and no warning.
  const videoTrack = tabStream.getVideoTracks()[0];
  const frameCount = () => videoTrack?.stats?.deliveredFrames ?? null;
  let lastFrames = frameCount();
  let lastTime = performance.now();
  let slowSince = null;
  s.progressTimer = setInterval(() => {
    const now = performance.now();
    const frames = frameCount();
    let fps = null;
    if (frames !== null && lastFrames !== null) {
      fps = Math.round(((frames - lastFrames) * 1000) / (now - lastTime) * 10) / 10;
      if (fps < SLOW_VIDEO_FPS) slowSince ??= now;
      else slowSince = null;
    }
    lastFrames = frames;
    lastTime = now;
    sendToSw({
      type: 'progress',
      opfsName,
      bytes: s.bytes,
      durationMs: Math.round(now - s.startedAt),
      fps,
      videoSlow: slowSince !== null && now - slowSince >= SLOW_VIDEO_MS,
    });
  }, PROGRESS_INTERVAL_MS);

  session = s;
  return { mimeType: recorder.mimeType, micActive: Boolean(micStream) };
}

function finishRecording(reason) {
  const s = session;
  if (!s) return Promise.resolve();
  if (!s.finishing) s.finishing = doFinish(s, reason);
  return s.finishing;
}

async function doFinish(s, reason) {
  clearInterval(s.progressTimer);
  const durationMs = Math.round(performance.now() - s.startedAt);
  try {
    if (s.recorder.state !== 'inactive') {
      const stopped = new Promise((resolve) => s.recorder.addEventListener('stop', resolve, { once: true }));
      s.recorder.stop();
      await stopped;
    }
    await s.writeQueue;
    await s.writer.close();
  } catch (err) {
    console.error('Error while stopping:', err);
  } finally {
    for (const stream of s.streams) stream.getTracks().forEach((t) => t.stop());
    s.audioCtx.close().catch(() => {});
    session = null;
  }

  try {
    const built = await buildDownloadUrl(s.opfsName, durationMs);
    await sendToSw({ type: 'finished', opfsName: s.opfsName, ...built, reason });
  } catch (err) {
    await sendToSw({ type: 'failed', opfsName: s.opfsName, error: String(err?.message || err) });
  }
}

/**
 * Builds the final file and its object URL. First tries the full index
 * (exact duration + Cues). Any problem falls back to the duration-only fix,
 * so the index can never lose or block a recording.
 * @returns {Promise<{url: string, durationMs: number, indexed: boolean}>}
 */
async function buildDownloadUrl(opfsName, durationMs) {
  const root = await navigator.storage.getDirectory();
  const file = await (await root.getFileHandle(opfsName)).getFile();
  if (file.size === 0) throw new Error('The recording is empty');

  let output;
  let finalDuration = durationMs;
  let indexed = false;
  let lastSent = -1;
  const onProgress = (fraction) => {
    const percent = Math.floor(fraction * 100);
    if (percent === lastSent) return;
    lastSent = percent;
    sendToSw({ type: 'saveProgress', opfsName, percent });
  };
  onProgress(0);
  try {
    const result = await addWebmIndex(file, { onProgress, timeoutMs: INDEX_TIMEOUT_MS });
    output = result.blob;
    finalDuration = Math.round(result.durationMs);
    indexed = true;
  } catch (err) {
    console.warn('Index not added; saving with the duration only:', err);
    output = await fixWebmDuration(file, durationMs);
  }

  const old = blobUrls.get(opfsName);
  if (old) URL.revokeObjectURL(old);
  const url = URL.createObjectURL(output);
  blobUrls.set(opfsName, url);
  finishedBlobs.set(opfsName, output);
  return { url, durationMs: finalDuration, indexed };
}

async function recover({ opfsName, durationMs }) {
  try {
    const built = await buildDownloadUrl(opfsName, durationMs);
    await sendToSw({ type: 'finished', opfsName, ...built, reason: 'recovered' });
  } catch (err) {
    await sendToSw({ type: 'failed', opfsName, error: String(err?.message || err) });
  }
}

async function release({ opfsName, deleteFile }) {
  if (activeUploads.has(opfsName)) {
    const prev = deferredReleases.get(opfsName);
    deferredReleases.set(opfsName, { deleteFile: Boolean(prev?.deleteFile || deleteFile) });
    return;
  }
  const url = blobUrls.get(opfsName);
  if (url) URL.revokeObjectURL(url);
  blobUrls.delete(opfsName);
  finishedBlobs.delete(opfsName);
  if (deleteFile) {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(opfsName).catch(() => {});
  }
}

const UPLOAD_MAX_ATTEMPTS = 3;
const UPLOAD_BACKOFF_BASE_MS = 2000;

async function runUpload(opfsName, apiKey) {
  let blob = finishedBlobs.get(opfsName);
  if (!blob) {
    const root = await navigator.storage.getDirectory();
    blob = await (await root.getFileHandle(opfsName)).getFile();
  }
  if (!blob || blob.size === 0) throw new Error('The recording is empty');

  let lastErr = null;
  for (let attempt = 0; attempt < UPLOAD_MAX_ATTEMPTS; attempt++) {
    try {
      return await uploadAudio(blob, apiKey);
    } catch (err) {
      lastErr = err;
      if (err?.status === 401 || err?.status === 403) break;
      if (attempt + 1 < UPLOAD_MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, UPLOAD_BACKOFF_BASE_MS * 2 ** attempt));
      }
    }
  }
  throw lastErr || new Error('Upload failed');
}

function startUpload({ opfsName, apiKey }) {
  if (activeUploads.has(opfsName)) return;
  const job = (async () => {
    let uploadUrl = null;
    let error = null;
    try {
      uploadUrl = await runUpload(opfsName, apiKey);
    } catch (err) {
      error = redactKey(err?.message || err, apiKey);
    } finally {
      activeUploads.delete(opfsName);
      const deferred = deferredReleases.get(opfsName);
      if (deferred) {
        deferredReleases.delete(opfsName);
        await release({ opfsName, deleteFile: deferred.deleteFile }).catch(() => {});
      }
    }
    if (uploadUrl) {
      await sendToSw({ type: 'uploaded', opfsName, uploadUrl });
    } else {
      await sendToSw({ type: 'uploadFailed', opfsName, error: error || 'Upload failed' });
    }
  })();
  activeUploads.set(opfsName, job);
}


// ---------- Auto mode: chunks recorded inside the Meet page ----------
// The page recorder (page-hook.js) sends 2 s WebM chunks through the content
// script; they are appended to OPFS here exactly like the tab recorder's.

// Chunks carry a sequence number given by the page recorder. They are written
// strictly in that order: one that arrives early is held until its
// predecessors come, and a predecessor that does not come within GAP_WAIT_MS
// is counted as missing (the file then has a hole; the content script closes
// it and starts a new one).
const GAP_WAIT_MS = 6000;
const MAX_HELD = 3;

const pageSessions = new Map(); // opfsName -> session

async function pageOpen({ opfsName }) {
  if (pageSessions.has(opfsName)) return {};
  const writer = createWriter();
  await writer.open(opfsName);
  const s = {
    opfsName, writer, writeQueue: Promise.resolve(), bytes: 0, chunks: 0, startedAt: performance.now(), lastChunkAt: performance.now(), finishing: null, writeError: null,
    expected: 0, held: new Map(), received: 0, missing: 0, duplicates: 0, outOfOrder: 0, writeErrors: 0, gaps: [],
  };
  s.progressTimer = setInterval(() => {
    drainChunks(s, false);
    sendToSw({ type: 'progress', opfsName, bytes: s.bytes, durationMs: Math.round(performance.now() - s.startedAt), fps: null, videoSlow: false });
  }, PROGRESS_INTERVAL_MS);
  pageSessions.set(opfsName, s);
  return {};
}

function b64ToBuffer(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function writeChunk(s, buffer) {
  s.writeQueue = s.writeQueue.then(async () => {
    try {
      const res = await s.writer.write(buffer);
      s.bytes = res.bytes;
      s.chunks += 1;
    } catch (err) {
      s.writeError = err;
      s.writeErrors += 1;
      console.error('Chunk write failed:', err);
    }
  });
}

/** Writes every held chunk that is next in line; gives up on a missing one after GAP_WAIT_MS (or at once with force). */
function drainChunks(s, force) {
  for (;;) {
    const next = s.held.get(s.expected);
    if (next) {
      s.held.delete(s.expected);
      s.expected += 1;
      writeChunk(s, next.buffer);
      continue;
    }
    if (s.held.size === 0) return;
    const now = performance.now();
    let first = Infinity;
    let oldest = Infinity;
    for (const [seq, h] of s.held) {
      if (seq < first) first = seq;
      if (h.at < oldest) oldest = h.at;
    }
    if (!force && s.held.size <= MAX_HELD && now - oldest <= GAP_WAIT_MS) return;
    s.missing += first - s.expected;
    s.gaps.push({ from: s.expected, to: first - 1 });
    console.error(`Chunks ${s.expected}..${first - 1} of ${s.opfsName} never arrived`);
    s.expected = first;
  }
}

function chunkStats(s) {
  return { received: s.received, written: s.chunks, missing: s.missing, duplicates: s.duplicates, outOfOrder: s.outOfOrder, writeErrors: s.writeErrors, gaps: s.gaps.slice(0, 20) };
}

/** @returns the answer for the content script: ok, or why the chunk cannot be stored. */
function pageChunk({ opfsName, seq, b64 }) {
  const s = pageSessions.get(opfsName);
  if (!s) return { ok: false, error: 'no session for this recording' };
  if (s.finishing) return { ok: true, late: true };
  if (s.writeError) return { ok: false, error: `write error: ${String(s.writeError?.message || s.writeError)}` };
  s.lastChunkAt = performance.now();
  s.received += 1;
  const n = Number.isInteger(seq) ? seq : s.expected + s.held.size; // a sender without numbers: arrival order
  if (n < s.expected || s.held.has(n)) {
    s.duplicates += 1; // a retry of a chunk that did arrive
  } else {
    if (n > s.expected) s.outOfOrder += 1;
    s.held.set(n, { buffer: b64ToBuffer(b64), at: performance.now() });
    drainChunks(s, false);
  }
  return { ok: true, missing: s.missing, written: s.expected };
}

/** Drops a recording that never got a chunk (failed start): no file, no failure record. */
async function pageDrop({ opfsName }) {
  const s = pageSessions.get(opfsName);
  if (s) {
    clearInterval(s.progressTimer);
    s.finishing = Promise.resolve();
    pageSessions.delete(opfsName);
    try {
      await s.writeQueue;
      await s.writer.close();
    } catch {}
  }
  const root = await navigator.storage.getDirectory();
  await root.removeEntry(opfsName).catch(() => {});
}

function finishPage(opfsName, reason) {
  const s = pageSessions.get(opfsName);
  if (!s) return Promise.resolve();
  if (!s.finishing) {
    s.finishing = (async () => {
      clearInterval(s.progressTimer);
      const durationMs = Math.round(s.lastChunkAt - s.startedAt) + 2000;
      drainChunks(s, true);
      try {
        await s.writeQueue;
        await s.writer.close();
      } catch (err) {
        console.error('Error while closing:', err);
      } finally {
        pageSessions.delete(opfsName);
      }
      try {
        const built = await buildDownloadUrl(opfsName, durationMs);
        await sendToSw({ type: 'finished', opfsName, ...built, reason: s.writeError ? 'write-error' : reason, chunks: chunkStats(s) });
      } catch (err) {
        await sendToSw({ type: 'failed', opfsName, error: String(err?.message || err) });
      }
    })();
  }
  return s.finishing;
}

// ---------- Messages from the service worker ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== TARGET.OFFSCREEN) return false;
  (async () => {
    try {
      switch (msg.type) {
        case 'start':
          sendResponse({ ok: true, ...(await startRecording(msg)) });
          break;
        case 'stop':
          if (msg.opfsName && pageSessions.has(msg.opfsName)) finishPage(msg.opfsName, msg.reason || 'user');
          else finishRecording('user');
          sendResponse({ ok: true });
          break;
        case 'recover':
          recover(msg);
          sendResponse({ ok: true });
          break;
        case 'release':
          await release(msg);
          sendResponse({ ok: true });
          break;
        case 'upload':
          startUpload(msg);
          sendResponse({ ok: true });
          break;
        case 'pageOpen':
          sendResponse({ ok: true, ...(await pageOpen(msg)) });
          break;
        case 'pageChunk':
          sendResponse(pageChunk(msg));
          break;
        case 'pageDrop':
          await pageDrop(msg);
          sendResponse({ ok: true });
          break;
        case 'ping':
          sendResponse({ ok: true, recording: Boolean(session) || pageSessions.size > 0 || activeUploads.size > 0 });
          break;
        default:
          sendResponse({ ok: false, error: `Unknown message: ${msg.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();
  return true;
});
