// End-to-end test without a real Meet call.
// Serves a fake page at https://meet.google.com/abc-defg-hij (Playwright route)
// with two looped-back RTCPeerConnections:
//   "me"     = 440 Hz tone sent with addTrack (like Meet's mic sender)
//   "others" = 880 Hz tone received from the second connection and played
//              either through an <audio> element or through Web Audio
// plus a hang-up button [jsname="CQylAd"] that disappears after CALL_MS.
// The extension must start on its own, stop on its own, and save
// MeetRec/*.webm whose left channel is 440 Hz and right channel is 880 Hz,
// with a sidecar .json that has startedAt and a health block.
//
// Modes:
//   audio | webaudio   happy path, the two ways Meet plays remote audio
//   watchdog           the recorder stops delivering chunks mid-call: the watchdog must
//                      raise (banner, alert in the service worker) and restart into a new file
//   retry              the recorder ignores the first start: no acknowledgement within 10 s
//                      must raise, and the start must be retried until it works
//   silent             the others' channel goes digitally silent while the far side keeps
//                      sending: the silence alarm must raise and a new file must have sound
//
// usage: npm i && npx playwright install chromium, then: node tests/e2e/fake-call.mjs [mode]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const MODE = process.argv[2] || 'audio';
const PLAYBACK = MODE === 'webaudio' ? 'webaudio' : 'audio';
const CALL_MS = { audio: 20_000, webaudio: 20_000, watchdog: 50_000, retry: 40_000, silent: 55_000 }[MODE];
if (!CALL_MS) { console.error(`unknown mode ${MODE}`); process.exit(2); }
const EXPECT_FILES = MODE === 'watchdog' || MODE === 'silent' ? 2 : 1;
const EXT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../extension');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mrec-prof-'));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'mrec-dl-'));

const PAGE = `<!doctype html><html><head><title>Meet - fake</title></head><body>
<div data-participant-id="spaces/x/devices/1" aria-label="Test Person"></div><div data-participant-id="spaces/x/devices/2"><i>more_vert</i><span class="notranslate">Other Guy</span></div>
<div id="call"><button jsname="CQylAd" aria-label="Leave call"><i class="google-symbols">call_end</i></button></div>
<script>
${MODE === 'retry' ? "window.postMessage({ source: 'mrec-ext', type: 'test', ignoreStarts: 1 }, location.origin);" : ''}
(async () => {
  const ctx = new AudioContext();
  await ctx.resume();
  const tone = (hz) => { const o = ctx.createOscillator(); o.frequency.value = hz; const g = ctx.createGain(); g.gain.value = 0.3; o.connect(g); const d = ctx.createMediaStreamDestination(); g.connect(d); o.start(); return d.stream.getAudioTracks()[0]; };
  // The far side lives in an about:blank iframe: the extension is not injected
  // there (all_frames: false), just as the other participants' browsers are
  // not hooked in a real call.
  const frame = document.createElement('iframe'); frame.style.display = 'none'; document.body.appendChild(frame);
  const W = frame.contentWindow;
  const fctx = new W.AudioContext(); await fctx.resume();
  const ftone = (hz) => { const o = fctx.createOscillator(); o.frequency.value = hz; const g = fctx.createGain(); g.gain.value = 0.3; o.connect(g); const d = fctx.createMediaStreamDestination(); g.connect(d); o.start(); return d.stream.getAudioTracks()[0]; };
  const a = new RTCPeerConnection(), b = new W.RTCPeerConnection();
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
  a.addTrack(tone(440));          // me -> others
  b.addTrack(ftone(880));         // others -> me
  a.ontrack = (e) => {
    const stream = new MediaStream([e.track]);
    if ('${PLAYBACK}' === 'webaudio') {
      const el = new Audio(); el.muted = true; el.srcObject = stream; el.play().catch(()=>{});
      const pctx = new AudioContext(); pctx.resume();
      pctx.createMediaStreamSource(stream).connect(pctx.destination);
    } else {
      const el = new Audio(); el.srcObject = stream; document.body.appendChild(el); el.play().catch(()=>{});
    }
  };
  const offer = await a.createOffer(); await a.setLocalDescription(offer); await b.setRemoteDescription(offer);
  const answer = await b.createAnswer(); await b.setLocalDescription(answer); await a.setRemoteDescription(answer);
  setTimeout(() => document.getElementById('call').remove(), ${CALL_MS});
})();
</script></body></html>`;

const ctx = await chromium.launchPersistentContext(profile, {
  headless: false,
  acceptDownloads: true,
  downloadsPath: downloads,
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
});
await ctx.route('https://meet.google.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }));

let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent('serviceworker');
const page = await ctx.newPage();
page.on('console', (m) => { if (m.text().includes('meet-recorder')) console.log('page:', m.text()); });
const t0 = Date.now();
await page.goto('https://meet.google.com/abc-defg-hij');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(8000);
console.log('name:', (await sw.evaluate(() => chrome.storage.session.get('rec'))).rec?.downloadName);

// Fault injection (page-hook.js 'test' message), 8 s into the call.
if (MODE === 'watchdog') await page.evaluate(() => window.postMessage({ source: 'mrec-ext', type: 'test', dropChunks: true }, location.origin));
if (MODE === 'silent') await page.evaluate(() => window.postMessage({ source: 'mrec-ext', type: 'test', muteOthers: true, silenceAlarmMs: 6000 }, location.origin));

// Watch the banner and the recording state while the call runs.
const banners = new Set();
const opfsNames = new Set();
let badgeDuringAlert = null;
const deadline = Date.now() + CALL_MS + 30_000;
let items = [];
const done = () => items.filter((i) => i.s === 'complete' && i.b > 10000).length >= EXPECT_FILES && Date.now() - t0 > CALL_MS + 6000;
while (Date.now() < deadline && !done()) {
  await sleep(1000);
  const kinds = await page.evaluate(() => document.getElementById('mrec-banner')?.dataset.kinds || '').catch(() => '');
  for (const k of kinds.split(' ').filter(Boolean)) {
    if (!banners.has(k)) console.log(`banner +${Math.round((Date.now() - t0) / 1000)}s:`, k, '|', await page.evaluate(() => document.getElementById('mrec-banner-text')?.textContent));
    banners.add(k);
    badgeDuringAlert ??= await sw.evaluate(() => chrome.action.getBadgeText({}));
  }
  const { rec } = await sw.evaluate(() => chrome.storage.session.get('rec'));
  if (rec?.opfsName) opfsNames.add(rec.opfsName);
  items = await sw.evaluate(() => chrome.downloads.search({ orderBy: ['startTime'] }).then((l) => l.map((i) => ({ f: i.filename, s: i.state, b: i.fileSize }))));
}
const bannerAtEnd = await page.evaluate(() => Boolean(document.getElementById('mrec-banner'))).catch(() => false);
const end = await sw.evaluate(async () => ({
  ...(await chrome.storage.session.get(['rec', 'lastError', 'lastResult', 'alerts', 'watchdogLog'])),
  badge: await chrome.action.getBadgeText({}),
  pending: (await chrome.storage.local.get('pending')).pending,
}));
console.log('downloads:', items);
console.log('state:', JSON.stringify({ rec: end.rec, lastError: end.lastError, alerts: end.alerts, badge: end.badge, pending: end.pending }));
console.log('watchdogLog:', JSON.stringify((end.watchdogLog || []).map((e) => `${e.state}:${e.kind}`)));
console.log('sessions:', [...opfsNames].length, 'banners seen:', [...banners], 'badge during alert:', JSON.stringify(badgeDuringAlert), 'banner at end:', bannerAtEnd);
await ctx.close();

// Playwright stores downloads under GUID names: tell audio from sidecar by content.
const complete = items.filter((i) => i.s === 'complete');
const isJson = (f) => fs.readFileSync(f).subarray(0, 1).toString() === '{';
const webms = complete.filter((i) => !isJson(i.f) && i.b > 10000);
const sidecars = complete.filter((i) => isJson(i.f)).map((i) => JSON.parse(fs.readFileSync(i.f, 'utf8')));
const fails = [];
const expect = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails.push(what); };

expect(webms.length === EXPECT_FILES, `${EXPECT_FILES} recording file(s) saved (got ${webms.length})`);
expect(sidecars.length === webms.length, `one sidecar per recording (got ${sidecars.length})`);
if (!webms.length) { console.error(`FAIL (${MODE}): no recording saved`); process.exit(1); }

// Dominant frequency per channel.
const tones = (file, ss, t) => {
  const peak = (ch) => {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-af', `pan=mono|c0=c${ch}`, '-ss', String(ss), '-t', String(t), '-f', 'f32le', '-ar', '8000', '-'], { maxBuffer: 1 << 26 });
    const x = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
    let rms = 0; for (const v of x) rms += v * v; rms = Math.sqrt(rms / x.length);
    const goertzel = (f) => { const k = 2 * Math.cos(2 * Math.PI * f / 8000); let s1 = 0, s2 = 0; for (const v of x) { const s = v + k * s1 - s2; s2 = s1; s1 = s; } return Math.sqrt(s1 * s1 + s2 * s2 - k * s1 * s2) / x.length; };
    return { rms: rms.toFixed(4), p440: goertzel(440).toFixed(4), p880: goertzel(880).toFixed(4) };
  };
  return { L: peak(0), R: peak(1) };
};
const channelsOk = ({ L, R }) => +L.p440 > 5 * +L.p880 && +R.p880 > 5 * +R.p440;

webms.forEach((w, i) => {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,channels:format=duration', '-of', 'compact', w.f]).toString().trim().replace(/\n/g, ' ');
  console.log(`file ${i + 1}:`, w.f, probe);
});
sidecars.forEach((s, i) => console.log(`sidecar ${i + 1}:`, JSON.stringify(s)));

// The last file is a healthy recording in every mode: left = me (440 Hz), right = others (880 Hz).
const last = webms[webms.length - 1];
const t = tones(last.f, 2, 6);
console.log('last file, left (me):', t.L, ' right (others):', t.R);
expect(channelsOk(t), 'last file: left channel is 440 Hz (me), right channel is 880 Hz (others)');

// Sidecar: existing keys kept, plus startedAt and health.
const sLast = sidecars[sidecars.length - 1] || {};
const sFirst = sidecars[0] || {};
for (const key of ['title', 'meetingCode', 'durationMs', 'file', 'participants', 'turns']) expect(key in sLast, `sidecar keeps "${key}"`);
expect(sLast.meetingCode === 'abc-defg-hij', 'sidecar meetingCode');
expect((sLast.participants || []).length === 2, 'sidecar lists the 2 participants on the page');
expect(Number.isFinite(sLast.startedAt) && Math.abs(sLast.startedAt - t0) < 120_000, `sidecar startedAt is an epoch ms of this run (${sLast.startedAt})`);
expect(sLast.startedAtIso === new Date(sLast.startedAt).toISOString(), `sidecar startedAtIso (${sLast.startedAtIso})`);
const h = sLast.health || {};
expect(h.chunks && h.chunks.missing === 0 && h.chunks.written >= 3 && h.chunks.received === h.chunks.written, `health.chunks: ${JSON.stringify(h.chunks)}`);
expect(h.levels && h.levels.me.peakDb > -30 && h.levels.others.peakDb > -30 && h.levels.me.rmsDb > -40 && h.levels.others.rmsDb > -40, `health.levels has real per-channel peak/RMS: ${JSON.stringify(h.levels)}`);
expect(Array.isArray(h.watchdog) && typeof h.restarts === 'number', 'health has watchdog[] and restarts');
const log = (end.watchdogLog || []).map((e) => `${e.state}:${e.kind}`);

if (MODE === 'audio' || MODE === 'webaudio') {
  expect(h.watchdog.length === 0 && h.restarts === 0 && banners.size === 0 && log.length === 0, 'happy path: no watchdog event, no banner, no restart');
}
if (MODE === 'watchdog') {
  expect(banners.has('no-chunks'), 'banner shown in the page for "no chunks"');
  expect(log.includes('raise:no-chunks'), 'service worker got the alert (notification + icon)');
  expect(badgeDuringAlert === '!', `toolbar icon had the error badge during the alert (${JSON.stringify(badgeDuringAlert)})`);
  expect((sFirst.health?.watchdog || []).some((e) => e.kind === 'no-chunks'), 'first file health.watchdog records no-chunks');
  expect(h.restarts === 1, `second file health.restarts === 1 (${h.restarts})`);
  expect(log.includes('clear:no-chunks') && !bannerAtEnd && end.badge === '', 'alert cleared after the restart recorded again');
}
if (MODE === 'retry') {
  expect(banners.has('no-ack'), 'banner shown when the recorder never acknowledged the start');
  expect(log.includes('raise:no-ack'), 'service worker got the alert');
  expect(h.startAttempts === 2, `the start was retried (health.startAttempts ${h.startAttempts})`);
  expect(h.watchdog.some((e) => e.kind === 'no-ack'), 'health.watchdog records no-ack');
  const leftovers = Object.values(end.pending || {}).filter((p) => p.status === 'saved-failed' || p.status === 'interrupted');
  expect(h.restarts === 0 && webms.length === 1 && leftovers.length === 0 && !end.lastError, 'the failed attempt left no file and no failure record');
  expect(log.includes('clear:no-ack') && !bannerAtEnd, 'alert cleared once recording works');
}
if (MODE === 'silent') {
  expect(banners.has('others-silent'), 'banner shown for the silent others channel');
  expect(log.includes('raise:others-silent'), 'service worker got the alert');
  const ev = (sFirst.health?.watchdog || []).filter((e) => e.kind === 'others-silent');
  expect(ev.length >= 1, `first file health.watchdog records others-silent: ${JSON.stringify(ev)}`);
  expect((sFirst.health?.levels?.others?.longestSilentS || 0) >= 6, `first file health.levels.others.longestSilentS (${sFirst.health?.levels?.others?.longestSilentS})`);
  expect(sFirst.health?.levels?.me?.silentPct === 0, 'the mic channel was not silent and raised nothing');
  expect(h.restarts === 1, `recovery restarted into a new file (health.restarts ${h.restarts})`);
  expect(log.includes('clear:others-silent') && !bannerAtEnd, 'alert cleared when sound came back');
}

console.log(fails.length ? `FAIL (${MODE}): ${fails.length} check(s)` : `PASS (${MODE})`);
process.exit(fails.length ? 1 : 0);
