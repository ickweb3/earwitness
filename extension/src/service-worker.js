// Service worker: owns the state machine and all chrome.* API calls.
// No state lives in globals. The worker can stop at any time; everything it
// needs is in chrome.storage.session (live state) or chrome.storage.local
// (crash-recovery records).

import {
  ALERT_BADGE,
  CRASH_ERROR,
  DEFAULT_OWNER_NAME,
  READY_LOOK,
  actionLookFor,
  ICONS_IDLE,
  ICONS_RECORDING,
  PRODUCT_NAME,
  STATE,
  TARGET,
  buildDownloadName,
  ASSEMBLYAI_ORIGIN,
  buildTranscriptDownloadName,
  meetingTitleSlug,
  meetingCodeFromUrl,
  migrateNoticeText,
} from './constants.js';
import { postChatNotice } from './meet-chat.js';
import { createTranscript, getTranscript, redactKey } from './assemblyai.js';
import { renderTranscript } from './transcript.js';

const OFFSCREEN_URL = 'src/offscreen.html';
const STARTING_TIMEOUT_MS = 30_000;
const TRANSCRIPT_POLL_ALARM = 'mrec-transcript-poll';
const TRANSCRIPT_TIMEOUT_MS = 3 * 60 * 60 * 1000;
const MAX_TRANSCRIPT_JOBS = 20;

// chrome.storage.session  { rec: RecState }
//   RecState = { state, tabId, meetingCode, opfsName, downloadName, startedAt, includeMic,
//                micActive, micError: {kind, detail}|null, mimeType, noticeText, notice, noticeStep, changedAt }
// chrome.storage.session  { downloads: { [downloadId]: opfsName } }
// chrome.storage.local    { pending: { [opfsName]: PendingRecord } }
//   PendingRecord = { opfsName, downloadName, meetingCode, startedAt, durationMs, bytes, status }
//   status: 'recording' | 'saving' | 'saved-failed' | 'interrupted'
// chrome.storage.session  { lastResult: { kind: 'saved', downloadId, fileName,
//                           durationMs, bytes, reason } | null }
// chrome.storage.local    { settings: { includeMic } }
// chrome.storage.session  { lastError: string|null }
// chrome.storage.session  { saveProgress: { opfsName, percent } } while a file is finalised
// chrome.storage.session  { alerts: { [tabId]: { [kind]: { text, at } } } }  watchdog problems (meet-auto.js)
// chrome.storage.local    { "names:<opfs>", "people:<opfs>", "health:<opfs>" }  sidecar parts from meet-auto.js

const IDLE_STATE = Object.freeze({ state: STATE.IDLE });

// ---------- Storage helpers ----------

async function getRec() {
  const { rec } = await chrome.storage.session.get('rec');
  return rec || IDLE_STATE;
}

async function setRec(rec) {
  await chrome.storage.session.set({ rec: { ...rec, changedAt: Date.now() } });
  await updateIcon(rec.state);
}

async function getPending() {
  const { pending = {} } = await chrome.storage.local.get('pending');
  return pending;
}

async function updatePending(opfsName, patch) {
  const pending = await getPending();
  if (patch === null) delete pending[opfsName];
  else pending[opfsName] = { ...pending[opfsName], opfsName, ...patch };
  await chrome.storage.local.set({ pending });
}

async function setLastError(message) {
  await chrome.storage.session.set({ lastError: message || null });
}

async function getAlerts() {
  const { alerts = {} } = await chrome.storage.session.get('alerts');
  return alerts;
}

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return settings;
}

async function getTranscripts() {
  const { transcripts = {} } = await chrome.storage.local.get('transcripts');
  return transcripts;
}

function pruneTranscripts(transcripts) {
  const entries = Object.entries(transcripts);
  if (entries.length <= MAX_TRANSCRIPT_JOBS) return transcripts;
  const active = entries.filter(([, j]) => j.status === 'uploading' || j.status === 'processing');
  const finished = entries
    .filter(([, j]) => j.status !== 'uploading' && j.status !== 'processing')
    .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));
  const keepCount = Math.max(0, MAX_TRANSCRIPT_JOBS - active.length);
  return Object.fromEntries([...active, ...finished.slice(0, keepCount)]);
}

async function saveTranscripts(transcripts) {
  await chrome.storage.local.set({ transcripts: pruneTranscripts(transcripts) });
}

async function updateTranscript(opfsName, patch) {
  const transcripts = await getTranscripts();
  if (!transcripts[opfsName] && !patch?.createdAt) return null;
  transcripts[opfsName] = { ...transcripts[opfsName], opfsName, ...patch, updatedAt: Date.now() };
  await saveTranscripts(transcripts);
  return transcripts[opfsName];
}

function latestTranscriptJob(transcripts) {
  let latest = null;
  for (const job of Object.values(transcripts)) {
    if (!latest || (job.createdAt || 0) > (latest.createdAt || 0)) latest = job;
  }
  if (!latest) return null;
  return {
    opfsName: latest.opfsName,
    status: latest.status,
    fileName: latest.fileName || null,
    error: latest.error || null,
    createdAt: latest.createdAt || null,
    updatedAt: latest.updatedAt || null,
    completedAt: latest.completedAt || null,
  };
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function notifyTranscript(opfsName, title, message) {
  await chrome.notifications
    .create(`mrec-tr-${opfsName}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title,
      message: String(message || '').slice(0, 300),
    })
    .catch((err) => console.warn('notification failed', err));
}

/** The newest problem text of one tab (or of any tab when tabId is undefined), or null. */
function alertTextOf(alerts, tabId) {
  const groups = tabId === undefined ? Object.values(alerts) : [alerts[tabId] || {}];
  let best = null;
  for (const g of groups) for (const a of Object.values(g)) if (!best || a.at > best.at) best = a;
  return best ? best.text : null;
}

// The toolbar icon shows the state: red icon while recording, and a red "!"
// badge (on every tab, so it is seen from wherever the user is) while the
// watchdog reports a problem.
async function updateIcon(state) {
  const active = state !== STATE.IDLE;
  const problem = alertTextOf(await getAlerts());
  await chrome.action.setIcon({ path: active ? ICONS_RECORDING : ICONS_IDLE });
  await chrome.action.setTitle({ title: problem ? `${PRODUCT_NAME}: PROBLEM: ${problem}` : active ? `${PRODUCT_NAME} — recording` : PRODUCT_NAME });
  await chrome.action.setBadgeText({ text: problem ? ALERT_BADGE.text : '' });
  if (problem) await chrome.action.setBadgeBackgroundColor({ color: ALERT_BADGE.color });
  await refreshMeetTabs(state);
}

/**
 * From meet-auto.js: a recording problem appeared ('raise') or went away
 * ('clear'). Shows a notification and the error look of the icon. The banner
 * inside the Meet tab is drawn by the content script itself.
 */
async function onWatchdog(tab, { state, kind, text }) {
  if (!tab?.id || !kind) return;
  const alerts = await getAlerts();
  const mine = { ...(alerts[tab.id] || {}) };
  const notificationId = `mrec-${tab.id}-${kind}`;
  if (state === 'raise') {
    mine[kind] = { text: String(text || kind).slice(0, 300), at: Date.now() };
    await chrome.notifications
      .create(notificationId, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
        title: `${PRODUCT_NAME}: recording problem`,
        message: mine[kind].text,
        priority: 2,
        requireInteraction: true,
      })
      .catch((err) => console.warn('notification failed', err));
  } else {
    delete mine[kind];
    await chrome.notifications.clear(notificationId).catch(() => {});
  }
  if (Object.keys(mine).length) alerts[tab.id] = mine;
  else delete alerts[tab.id];
  await chrome.storage.session.set({ alerts });
  const { watchdogLog = [] } = await chrome.storage.session.get('watchdogLog');
  watchdogLog.push({ at: Date.now(), tabId: tab.id, state, kind, text: text || null });
  await chrome.storage.session.set({ watchdogLog: watchdogLog.slice(-50) });
  await updateIcon((await getRec()).state);
}

async function dropAlerts(tabId) {
  const alerts = await getAlerts();
  if (!alerts[tabId]) return;
  for (const kind of Object.keys(alerts[tabId])) await chrome.notifications.clear(`mrec-${tabId}-${kind}`).catch(() => {});
  delete alerts[tabId];
  await chrome.storage.session.set({ alerts });
  await updateIcon((await getRec()).state);
}

/**
 * Per-tab toolbar look. Per-tab values override the global ones, and Chrome
 * cannot clear a per-tab title or icon (only the badge, with text: null). So
 * every tab that got per-tab values is kept in chrome.storage.session
 * ("lookTabs") and is always set to the look of the current state: ready on a
 * Meet call, recording while a recording runs, normal otherwise.
 */
async function applyTabLook(tabId, url, state) {
  const look = actionLookFor(state, url, alertTextOf(await getAlerts(), tabId));
  try {
    await chrome.action.setTitle({ tabId, title: look.title });
    await chrome.action.setBadgeText({ tabId, text: look.badgeText || null });
    if (look.badgeColor) await chrome.action.setBadgeBackgroundColor({ tabId, color: look.badgeColor });
    // A per-tab icon only once a real "ready" icon exists (it cannot be cleared).
    if (READY_LOOK.icons) await chrome.action.setIcon({ tabId, path: look.icons });
  } catch {
    return; // the tab closed in the meantime
  }
  const { lookTabs = [] } = await chrome.storage.session.get('lookTabs');
  if (!lookTabs.includes(tabId)) await chrome.storage.session.set({ lookTabs: [...lookTabs, tabId] });
}

async function refreshMeetTabs(state) {
  const recState = state ?? (await getRec()).state;
  // Host access to meet.google.com lets us see these tabs' URLs (no "tabs" permission).
  const meetTabs = await chrome.tabs.query({ url: 'https://meet.google.com/*' });
  const { lookTabs = [] } = await chrome.storage.session.get('lookTabs');
  const ids = new Set([...meetTabs.map((t) => t.id), ...lookTabs]);
  const alive = [];
  for (const id of ids) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab) continue;
    alive.push(id);
    await applyTabLook(id, tab.url, recState);
  }
  await chrome.storage.session.set({ lookTabs: alive });
}

/** What the popup shows after a recording ends: saved file or an error. */
async function setLastResult(result) {
  await chrome.storage.session.set({ lastResult: result || null });
}

// ---------- Offscreen document ----------

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['USER_MEDIA', 'BLOBS'],
      justification: 'Record the call audio and write it to a local file.',
    });
  } catch (err) {
    // A parallel call can create it first; that is fine.
    if (!String(err?.message).includes('single offscreen')) throw err;
  }
}

async function closeOffscreenIfUnused() {
  const rec = await getRec();
  if (rec.state !== STATE.IDLE) return;
  const { downloads = {} } = await chrome.storage.session.get('downloads');
  if (Object.keys(downloads).length > 0) return;
  const transcripts = await getTranscripts();
  if (Object.values(transcripts).some((j) => j.status === 'uploading')) return;
  if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => {});
}

async function sendToOffscreen(message) {
  const res = await chrome.runtime.sendMessage({ target: TARGET.OFFSCREEN, ...message });
  if (!res?.ok) throw new Error(res?.error || 'No answer from the recorder');
  return res;
}

// ---------- Commands ----------

async function startRecording({ tabId, includeMic, notice, quality }) {
  const rec = await getRec();
  if (rec.state !== STATE.IDLE) throw new Error(`Cannot start while ${rec.state}`);

  const tab = await chrome.tabs.get(tabId);
  const settings = await getSettings();
  const startedAt = Date.now();
  const opfsName = `rec-${startedAt}.webm`;
  const meetingCode = meetingCodeFromUrl(tab.url);
  const downloadName = buildDownloadName(meetingCode, new Date(startedAt), 'video', null, settings.recordingsFolder);
  const noticeText = notice?.enabled && meetingCode ? String(notice.text || '').slice(0, 500) : null;
  const base = { tabId, meetingCode, opfsName, downloadName, startedAt, includeMic, noticeText };

  await setRec({ state: STATE.STARTING, ...base });
  await setLastError(null);
  await setLastResult(null);
  try {
    // The popup was opened by the user on this tab, which grants the capture.
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    const tabPixels = await readTabPixels(tabId);
    await ensureOffscreen();
    await updatePending(opfsName, { downloadName, meetingCode, startedAt, durationMs: 0, bytes: 0, status: 'recording' });
    const videoQuality = quality || settings.videoQuality;
    const res = await sendToOffscreen({ type: 'start', streamId, includeMic, opfsName, quality: videoQuality, tabPixels });
    await setRec({ state: STATE.RECORDING, ...base, micActive: res.micActive, micError: res.micError || null, micAttempt: res.micAttempt || null, mimeType: res.mimeType, video: res.video, videoQuality: videoQuality || null });
  } catch (err) {
    await updatePending(opfsName, null);
    await setRec(IDLE_STATE);
    await closeOffscreenIfUnused();
    throw err;
  }
  // Consent aid: only after the capture runs, and only when the user turned it on.
  if (noticeText) await postNotice();
}

/**
 * Posts the notice in the Meet chat of the recorded tab. Triggered only by
 * the user's Start click or "Post the notice again". The result in rec.notice
 * is 'pending' | 'posted' | 'failed'; 'posted' means the script saw the
 * message in the chat.
 */
async function postNotice() {
  const rec = await getRec();
  if (rec.state !== STATE.RECORDING || !rec.noticeText) throw new Error('No notice to post');
  await setRec({ ...rec, notice: 'pending', noticeStep: null });
  let result;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: rec.tabId },
      func: postChatNotice,
      args: [rec.noticeText],
    });
    result = injection?.result || { ok: false, step: 'no-result' };
  } catch (err) {
    console.warn('Notice injection failed:', err);
    result = { ok: false, step: 'injection-failed' };
  }
  const latest = await getRec();
  if (latest.opfsName !== rec.opfsName || latest.state !== STATE.RECORDING) return;
  await setRec({ ...latest, notice: result.ok ? 'posted' : 'failed', noticeStep: String(result.step) });
}

/**
 * The tab's size in real pixels (window size × devicePixelRatio). Reads only
 * these two numbers. Null when the page cannot be scripted (then the preset
 * maximum is used).
 */
async function readTabPixels(tabId) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        width: Math.round(window.innerWidth * window.devicePixelRatio),
        height: Math.round(window.innerHeight * window.devicePixelRatio),
      }),
    });
    const r = injection?.result;
    return r && r.width > 0 && r.height > 0 ? r : null;
  } catch {
    return null;
  }
}


// ---------- Auto mode: the recorder runs inside the Meet page ----------

/** Called by meet-auto.js when the user joins a call (or a dead recorder restarts). */
async function pageStart(tab, trigger) {
  if (!tab?.id) throw new Error('No tab');
  let rec = await getRec();
  if (rec.state !== STATE.IDLE) {
    // The same tab reloaded mid-call: close the old file, start a new one.
    if (rec.mode === 'page' && rec.tabId === tab.id) {
      await stopRecording({ skipContent: true }).catch(() => {});
    } else {
      throw new Error(`Cannot start while ${rec.state}`);
    }
  }
  const settings = await getSettings();
  const startedAt = Date.now();
  const opfsName = `rec-${startedAt}.webm`;
  const meetingCode = meetingCodeFromUrl(tab.url);
  const downloadName = buildDownloadName(meetingCode, new Date(startedAt), 'audio', meetingTitleSlug(tab.title, meetingCode), settings.recordingsFolder);
  const base = { mode: 'page', trigger, tabId: tab.id, meetingCode, opfsName, downloadName, startedAt, includeMic: true, micActive: true, noticeText: null, title: tab.title || null };
  await setRec({ state: STATE.STARTING, ...base });
  await setLastError(null);
  await setLastResult(null);
  try {
    await ensureOffscreen();
    await updatePending(opfsName, { mode: 'page', downloadName, meetingCode, title: base.title, startedAt, durationMs: 0, bytes: 0, status: 'recording' });
    await sendToOffscreen({ type: 'pageOpen', opfsName });
    await setRec({ state: STATE.RECORDING, ...base, mimeType: 'audio/webm;codecs=opus' });
  } catch (err) {
    await updatePending(opfsName, null);
    await setRec(IDLE_STATE);
    await closeOffscreenIfUnused();
    throw err;
  }
  return { opfsName };
}

/**
 * From meet-auto.js: a start that never produced a chunk (the recorder did not
 * answer). Nothing to save: forget the file instead of reporting an empty one.
 */
async function pageAbort(opfsName) {
  const rec = await getRec();
  await sendToOffscreen({ type: 'pageDrop', opfsName }).catch(() => {});
  await chrome.storage.local.remove([`names:${opfsName}`, `people:${opfsName}`, `health:${opfsName}`]);
  await updatePending(opfsName, null);
  if (rec.opfsName === opfsName) await setRec(IDLE_STATE);
  await closeOffscreenIfUnused();
}

/** Asks the Meet tab to stop its recorder and hand over the last chunk. */
async function stopPageInTab(tabId, byUser) {
  try {
    await Promise.race([
      chrome.tabs.sendMessage(tabId, { target: 'content', type: 'stopPage', byUser, reason: byUser ? 'user' : 'stop' }),
      new Promise((resolve) => setTimeout(resolve, 7000)),
    ]);
  } catch {
    // The tab is gone or reloaded; the chunks already on disk are the recording.
  }
}

/**
 * Saves "<file>.json" next to the audio, always: title, meeting code, when the recording started, participants seen on
 * the page, who spoke when (if captions were on), and a health block: channel
 * levels, chunk integrity, restarts and watchdog events.
 */
async function saveNames(opfsName, downloadName, extra, chunks) {
  const nKey = `names:${opfsName}`;
  const pKey = `people:${opfsName}`;
  const hKey = `health:${opfsName}`;
  const { [nKey]: names, [pKey]: people, [hKey]: health } = await chrome.storage.local.get([nKey, pKey, hKey]);
  await chrome.storage.local.remove([nKey, pKey, hKey]);
  // The page recorder's own clock is the audio's zero; the service worker's start is the fallback.
  const startedAt = health?.startedAt || names?.startedAt || extra.startedAt || null;
  const { startedAt: _recorderStart, ...pageHealth } = health || {};
  const doc = {
    ...extra,
    startedAt,
    startedAtIso: startedAt ? new Date(startedAt).toISOString() : null,
    extensionVersion: chrome.runtime.getManifest().version,
    health: { ...pageHealth, chunks: chunks || null },
    participants: people || [],
    turns: names?.turns || [],
  };
  const json = JSON.stringify(doc, null, 1);
  const bytes = new TextEncoder().encode(json);
  const url = `data:application/json;base64,${bytesToBase64(bytes)}`;
  await chrome.downloads.download({ url, filename: downloadName.replace(/\.webm$/, '.json'), saveAs: false, conflictAction: 'uniquify' }).catch((err) => console.warn('meta download failed', err));
  return doc;
}

async function stopRecording({ byUser = false, skipContent = false, reason = null } = {}) {
  const rec = await getRec();
  if (rec.state !== STATE.RECORDING) return;
  await setRec({ ...rec, state: STATE.STOPPING });
  if (rec.mode === 'page' && !skipContent) await stopPageInTab(rec.tabId, byUser);
  try {
    await sendToOffscreen({ type: 'stop', opfsName: rec.opfsName, reason: reason || (byUser ? 'user' : null) });
  } catch (err) {
    // The recorder is gone. Keep the file for recovery.
    await markInterrupted(rec.opfsName);
    await setRec(IDLE_STATE);
    throw err;
  }
  // The offscreen document answers later with a "finished" message.
}

async function markInterrupted(opfsName) {
  const pending = await getPending();
  if (pending[opfsName]) await updatePending(opfsName, { status: 'interrupted' });
}

async function recoverRecording(opfsName) {
  const pending = await getPending();
  const item = pending[opfsName];
  if (!item) throw new Error('Recording not found');
  const rec = await getRec();
  if (rec.opfsName === opfsName && rec.state !== STATE.IDLE) throw new Error('This recording is still active');
  await ensureOffscreen();
  await updatePending(opfsName, { status: 'saving' });
  await sendToOffscreen({ type: 'recover', opfsName, durationMs: item.durationMs });
}

async function discardRecording(opfsName) {
  const rec = await getRec();
  if (rec.opfsName === opfsName && rec.state !== STATE.IDLE) throw new Error('This recording is still active');
  await ensureOffscreen();
  await sendToOffscreen({ type: 'release', opfsName, deleteFile: true });
  await updatePending(opfsName, null);
  await closeOffscreenIfUnused();
}

/**
 * Makes the stored state agree with reality. Called on every status request
 * and on startup: the offscreen document can crash, or the browser can restart.
 */
async function reconcile() {
  const rec = await getRec();
  if (rec.state === STATE.IDLE) {
    await updateIcon(STATE.IDLE);
  } else {
    // While starting, the offscreen document may not exist yet; only a timeout counts.
    const dead =
      rec.state === STATE.STARTING
        ? Date.now() - (rec.changedAt || 0) > STARTING_TIMEOUT_MS
        : !(await hasOffscreen());
    if (dead) {
      await markInterrupted(rec.opfsName);
      await setRec(IDLE_STATE);
      await setLastError(CRASH_ERROR);
    }
  }
  const { saveProgress } = await chrome.storage.session.get('saveProgress');
  if (saveProgress && !(await hasOffscreen())) await chrome.storage.session.remove('saveProgress');

  // Records left in "recording"/"saving" state with no live session are from a crash.
  const now = await getRec();
  const pending = await getPending();
  const { downloads = {} } = await chrome.storage.session.get('downloads');
  const downloading = new Set(Object.values(downloads).map((d) => d.opfsName));
  for (const item of Object.values(pending)) {
    const live = item.opfsName === now.opfsName && now.state !== STATE.IDLE;
    if (!live && !downloading.has(item.opfsName) && (item.status === 'recording' || item.status === 'saving')) {
      await updatePending(item.opfsName, { status: 'interrupted' });
    }
  }

  // Reconcile transcription jobs.
  const transcripts = await getTranscripts();
  const jobs = Object.values(transcripts);
  if (jobs.length > 0) {
    const offscreenAlive = await hasOffscreen();
    const nowMs = Date.now();
    let changed = false;
    for (const job of jobs) {
      if (job.status === 'uploading' && !offscreenAlive) {
        transcripts[job.opfsName] = { ...job, status: 'failed', error: 'upload interrupted', updatedAt: nowMs };
        changed = true;
        await notifyTranscript(job.opfsName, 'Transcript failed', 'Transcript failed: upload interrupted');
      } else if (job.status === 'processing' && nowMs - (job.processingSince || job.createdAt || 0) > TRANSCRIPT_TIMEOUT_MS) {
        transcripts[job.opfsName] = { ...job, status: 'failed', error: 'timed out', updatedAt: nowMs };
        changed = true;
        await notifyTranscript(job.opfsName, 'Transcript failed', 'Transcript failed: timed out');
      }
    }
    if (changed) await saveTranscripts(transcripts);
    const hasProcessing = Object.values(transcripts).some((j) => j.status === 'processing');
    if (hasProcessing) {
      const settings = await getSettings();
      if (settings.transcribe && String(settings.assemblyaiKey || '').trim()) {
        const existing = await chrome.alarms.get(TRANSCRIPT_POLL_ALARM);
        if (!existing) await chrome.alarms.create(TRANSCRIPT_POLL_ALARM, { periodInMinutes: 0.5 });
      } else {
        await chrome.alarms.clear(TRANSCRIPT_POLL_ALARM);
      }
    } else {
      await chrome.alarms.clear(TRANSCRIPT_POLL_ALARM);
    }
  }
}

async function getStatus() {
  await reconcile();
  const transcripts = await getTranscripts();
  if (Object.values(transcripts).some((j) => j.status === 'processing')) {
    pollTranscripts().catch((err) => console.warn('[transcript-poll]', err));
  }
  const rec = await getRec();
  const pending = await getPending();
  const { lastError = null, lastResult = null, saveProgress = null } = await chrome.storage.session.get([
    'lastError',
    'lastResult',
    'saveProgress',
  ]);
  const recoverable = Object.values(pending).filter((p) => p.status === 'interrupted' || p.status === 'saved-failed');
  const live = rec.opfsName ? pending[rec.opfsName] : null;
  return { rec, bytes: live?.bytes || 0, recoverable, lastError, lastResult, saveProgress, lastTranscriptJob: latestTranscriptJob(transcripts) };
}

// ---------- Transcription (AssemblyAI, opt-in) ----------

async function startTranscriptionJob(opfsName, downloadName, durationMs, sidecar, apiKey) {
  const nowMs = Date.now();
  await updateTranscript(opfsName, {
    status: 'uploading',
    downloadName,
    title: sidecar?.title || null,
    meetingCode: sidecar?.meetingCode || null,
    startedAt: sidecar?.startedAt || null,
    durationMs: sidecar?.durationMs ?? durationMs ?? null,
    participants: sidecar?.participants || [],
    turns: sidecar?.turns || [],
    meRmsDb: sidecar?.health?.levels?.me?.rmsDb ?? null,
    transcriptId: null,
    fileName: null,
    error: null,
    createdAt: nowMs,
    processingSince: null,
    completedAt: null,
  });
  try {
    await sendToOffscreen({ type: 'upload', opfsName, apiKey });
  } catch (err) {
    const reason = redactKey(err?.message || err, apiKey);
    await updateTranscript(opfsName, { status: 'failed', error: reason });
    await notifyTranscript(opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
  }
}

async function onUploaded({ opfsName, uploadUrl }) {
  const settings = await getSettings();
  const apiKey = String(settings.assemblyaiKey || '').trim();
  const transcripts = await getTranscripts();
  if (!transcripts[opfsName]) {
    await closeOffscreenIfUnused();
    return;
  }
  if (!settings.transcribe || !apiKey) {
    const reason = 'transcription disabled';
    await updateTranscript(opfsName, { status: 'failed', error: reason });
    await closeOffscreenIfUnused();
    return;
  }
  try {
    const transcriptId = await createTranscript(uploadUrl, apiKey, { language: settings.transcriptLanguage || '' });
    await updateTranscript(opfsName, { status: 'processing', transcriptId, processingSince: Date.now(), error: null });
    await chrome.alarms.create(TRANSCRIPT_POLL_ALARM, { periodInMinutes: 0.5 });
  } catch (err) {
    const reason = redactKey(err?.message || err, apiKey);
    await updateTranscript(opfsName, { status: 'failed', error: reason });
    await notifyTranscript(opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
  } finally {
    await closeOffscreenIfUnused();
  }
}

async function onUploadFailed({ opfsName, error }) {
  const settings = await getSettings();
  const reason = redactKey(error || 'upload failed', settings.assemblyaiKey || '');
  await updateTranscript(opfsName, { status: 'failed', error: reason });
  await notifyTranscript(opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
  await closeOffscreenIfUnused();
}

let pollingPromise = null;

function pollTranscripts() {
  if (!pollingPromise) {
    pollingPromise = doPollTranscripts().finally(() => {
      pollingPromise = null;
    });
  }
  return pollingPromise;
}

async function doPollTranscripts() {
  const settings = await getSettings();
  const apiKey = String(settings.assemblyaiKey || '').trim();
  const transcripts = await getTranscripts();
  const processing = Object.values(transcripts).filter((j) => j.status === 'processing' && j.transcriptId);
  // Jobs already sent keep being polled even if the toggle was turned off since.
  if (processing.length === 0 || !apiKey) {
    await chrome.alarms.clear(TRANSCRIPT_POLL_ALARM);
    return;
  }

  for (const job of processing) {
    let data;
    try {
      data = await getTranscript(job.transcriptId, apiKey);
    } catch (err) {
      const reason = redactKey(err?.message || err, apiKey);
      if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
        await updateTranscript(job.opfsName, { status: 'failed', error: reason });
        await notifyTranscript(job.opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
      } else {
        console.warn('[transcript-poll]', reason);
      }
      continue;
    }

    if (data.status === 'completed') {
      try {
        const md = renderTranscript(
          data,
          {
            title: job.title,
            meetingCode: job.meetingCode,
            startedAt: job.startedAt,
            durationMs: job.durationMs,
            participants: job.participants,
            turns: job.turns,
            health: { levels: { me: { rmsDb: job.meRmsDb } } },
          },
          { ownerName: settings.ownerName || DEFAULT_OWNER_NAME },
        );
        const mdPath = buildTranscriptDownloadName(job.downloadName, settings.transcriptsFolder || '');
        const bytes = new TextEncoder().encode(md);
        const url = `data:text/markdown;charset=utf-8;base64,${bytesToBase64(bytes)}`;
        await chrome.downloads.download({ url, filename: mdPath, saveAs: false, conflictAction: 'uniquify' });
        const fileName = mdPath.split('/').pop();
        await updateTranscript(job.opfsName, { status: 'done', fileName, completedAt: Date.now(), error: null });
        await notifyTranscript(job.opfsName, 'Transcript saved', fileName);
      } catch (err) {
        const reason = redactKey(err?.message || err, apiKey);
        await updateTranscript(job.opfsName, { status: 'failed', error: reason });
        await notifyTranscript(job.opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
      }
    } else if (data.status === 'error') {
      const reason = redactKey(data.error || 'transcription failed', apiKey);
      await updateTranscript(job.opfsName, { status: 'failed', error: reason });
      await notifyTranscript(job.opfsName, 'Transcript failed', `Transcript failed: ${reason}`);
    }
  }

  const remaining = await getTranscripts();
  if (!Object.values(remaining).some((j) => j.status === 'processing')) {
    await chrome.alarms.clear(TRANSCRIPT_POLL_ALARM);
  }
}

// ---------- Messages from the offscreen document ----------

async function onFinished({ opfsName, url, durationMs, reason, chunks }) {
  await chrome.storage.session.remove('saveProgress');
  const settings = await getSettings();
  const pending = await getPending();
  const item = pending[opfsName];
  const downloadName = item?.downloadName || buildDownloadName(null, new Date(), 'video', null, settings.recordingsFolder);
  await updatePending(opfsName, { status: 'saving', durationMs });

  const rec = await getRec();
  if (rec.opfsName === opfsName) await setRec(IDLE_STATE);
  await setLastError(reason === 'write-error' ? 'Could not write to disk. The recording stopped early.' : null);

  // The sidecar and the transcription start come before the download (the
  // download's completion releases the file), but they must never block it.
  if (chunks || item?.mode === 'page') {
    try {
      const sidecar = await saveNames(
        opfsName,
        downloadName,
        {
          title: (item?.title || '').replace(/^\s*(Google\s+)?Meet\s*[–—-]?\s*/i, '') || null,
          meetingCode: item?.meetingCode || null,
          durationMs,
          file: downloadName.split('/').pop(),
          startedAt: item?.startedAt || null,
          endReason: reason || null,
        },
        chunks,
      );
      const apiKey = String(settings.assemblyaiKey || '').trim();
      if (settings.transcribe && apiKey) {
        await startTranscriptionJob(opfsName, downloadName, durationMs, sidecar, apiKey);
      }
    } catch (err) {
      console.warn('sidecar / transcription start failed', err);
    }
  }

  try {
    const downloadId = await chrome.downloads.download({ url, filename: downloadName, saveAs: false, conflictAction: 'uniquify' });
    const { downloads = {} } = await chrome.storage.session.get('downloads');
    downloads[downloadId] = { opfsName, durationMs, reason };
    await chrome.storage.session.set({ downloads });
  } catch (err) {
    await updatePending(opfsName, { status: 'saved-failed' });
    await setLastError(`Download failed: ${err.message}`);
  }
}

async function onFailed({ opfsName, error }) {
  await chrome.storage.session.remove('saveProgress');
  const rec = await getRec();
  if (rec.opfsName === opfsName) await setRec(IDLE_STATE);
  await updatePending(opfsName, { status: 'saved-failed' });
  await setLastError(`Could not save the recording: ${error}`);
}

async function onProgress({ opfsName, bytes, durationMs, fps, videoSlow }) {
  const pending = await getPending();
  if (pending[opfsName]) await updatePending(opfsName, { bytes, durationMs });
  // Write the live state only when the warning flag changes, plus the last fps
  // (for "Copy details"), to keep storage writes low.
  const rec = await getRec();
  if (rec.opfsName !== opfsName || rec.state !== STATE.RECORDING) return;
  if (Boolean(rec.videoSlow) !== Boolean(videoSlow) || rec.fps === undefined) {
    await setRec({ ...rec, videoSlow: Boolean(videoSlow), fps });
  } else {
    await chrome.storage.session.set({ lastFps: fps });
  }
}

// ---------- Listeners (registered at top level) ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== TARGET.SW) return false;
  const handlers = {
    // From the popup
    getStatus: () => getStatus(),
    start: () => startRecording(msg),
    stop: () => stopRecording({ byUser: true }),
    postNotice: () => postNotice(),
    recover: () => recoverRecording(msg.opfsName),
    discard: () => discardRecording(msg.opfsName),
    clearError: () => setLastError(null),
    clearResult: async () => {
      await setLastResult(null);
      await setLastError(null);
    },
    // From the offscreen document
    finished: () => onFinished(msg),
    failed: () => onFailed(msg),
    progress: () => onProgress(msg),
    saveProgress: () => chrome.storage.session.set({ saveProgress: { opfsName: msg.opfsName, percent: msg.percent } }),
    uploaded: () => onUploaded(msg),
    uploadFailed: () => onUploadFailed(msg),
    // From the Meet content script (meet-auto.js)
    pageStart: () => pageStart(_sender.tab, msg.trigger),
    pageEnd: async () => {
      const rec = await getRec();
      if (rec.state === STATE.RECORDING && rec.opfsName === msg.opfsName) await stopRecording({ skipContent: true, reason: msg.reason });
    },
    pageAbort: () => pageAbort(msg.opfsName),
    watchdog: () => onWatchdog(_sender.tab, msg),
    meetCallEnded: async () => {
      const rec = await getRec();
      if (rec.state === STATE.RECORDING && rec.tabId === _sender.tab?.id) await stopRecording();
    },
  };
  const handler = handlers[msg.type];
  if (!handler) return false;
  (async () => {
    try {
      sendResponse({ ok: true, data: await handler() });
    } catch (err) {
      console.error(`[${msg.type}]`, err);
      sendResponse({ ok: false, error: String(err?.message || err) });
    }
  })();
  return true;
});

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state) return;
  const { downloads = {} } = await chrome.storage.session.get('downloads');
  const entry = downloads[delta.id];
  if (!entry) return;
  const state = delta.state.current;
  if (state !== 'complete' && state !== 'interrupted') return;

  const { opfsName, durationMs, reason } = entry;
  delete downloads[delta.id];
  await chrome.storage.session.set({ downloads });
  if (state === 'complete') {
    const [item] = await chrome.downloads.search({ id: delta.id });
    const fileName = (item?.filename || '').split(/[\\/]/).pop();
    await sendToOffscreen({ type: 'release', opfsName, deleteFile: true }).catch(() => {});
    await updatePending(opfsName, null);
    await setLastResult({ kind: 'saved', downloadId: delta.id, fileName, durationMs, bytes: item?.fileSize || 0, reason });
  } else {
    await sendToOffscreen({ type: 'release', opfsName, deleteFile: false }).catch(() => {});
    await updatePending(opfsName, { status: 'saved-failed' });
    await setLastError('The download was interrupted. You can try to save the recording again.');
  }
  await closeOffscreenIfUnused();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { lookTabs = [] } = await chrome.storage.session.get('lookTabs');
  if (lookTabs.includes(tabId)) await chrome.storage.session.set({ lookTabs: lookTabs.filter((id) => id !== tabId) });
  await dropAlerts(tabId);
  const rec = await getRec();
  if (rec.state === STATE.RECORDING && rec.tabId === tabId) await stopRecording().catch(() => {});
});

// A full page load in the recorded tab that leaves the meeting ends the call.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return;
  const rec = await getRec();
  if (rec.state !== STATE.RECORDING || rec.tabId !== tabId) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (rec.meetingCode && meetingCodeFromUrl(tab?.url) !== rec.meetingCode) await stopRecording().catch(() => {});
});

// Ready look on Meet call tabs: update when a tab navigates. A tab that leaves
// meet.google.com reports no URL to us, and gets the normal look.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading') await dropAlerts(tabId); // a reloaded page starts clean
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  const { lookTabs = [] } = await chrome.storage.session.get('lookTabs');
  // Only Meet tabs and tabs that already have per-tab values need a look.
  if (!meetingCodeFromUrl(tab.url) && !lookTabs.includes(tabId)) return;
  await applyTabLook(tabId, tab.url, (await getRec()).state);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TRANSCRIPT_POLL_ALARM) pollTranscripts().catch((err) => console.warn('[transcript-poll]', err));
});

// Chrome's permission prompt closes the popup, so the popup cannot save the
// toggle itself after a grant: it stores `transcribePending` and the grant
// lands here. A revoked permission turns transcription off.
const hasAssemblyOrigin = (p) => (p?.origins || []).some((o) => o.startsWith(ASSEMBLYAI_ORIGIN.replace(/\*$/, '')));
chrome.permissions.onAdded.addListener(async (p) => {
  if (!hasAssemblyOrigin(p)) return;
  const settings = await getSettings();
  if (!settings.transcribePending) return;
  await chrome.storage.local.set({ settings: { ...settings, transcribe: true, transcribePending: false } });
});
chrome.permissions.onRemoved.addListener(async (p) => {
  if (!hasAssemblyOrigin(p)) return;
  const settings = await getSettings();
  await chrome.storage.local.set({ settings: { ...settings, transcribe: false, transcribePending: false } });
});

chrome.runtime.onStartup.addListener(() => reconcile());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'update') {
    const { settings } = await chrome.storage.local.get('settings');
    const migrated = migrateNoticeText(settings?.noticeText);
    if (settings && migrated !== settings.noticeText) {
      await chrome.storage.local.set({ settings: { ...settings, noticeText: migrated } });
    }
  }
  await reconcile();
  await refreshMeetTabs();

});
