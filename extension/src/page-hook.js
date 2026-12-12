// Runs in Meet's own page context ("world": "MAIN", document_start), before
// any Meet script, so it sees the audio Meet plays and the audio Meet sends.
// No tabCapture and no microphone permission: that is what lets the recording
// start on its own when a call begins.
//
// The recording is stereo Opus/WebM:
//   left  = me      (the audio track Meet sends to the others; silent while muted)
//   right = others  (everything Meet plays to the user)
//
// "Others" comes from two places, merged and de-duplicated:
//   1. Web Audio: every node Meet connects to an AudioDestinationNode is also
//      routed into a MediaStreamDestination of its own context and from there
//      into our mix.
//   2. <audio>/<video> elements playing a WebRTC MediaStream (srcObject), when
//      they are not muted. Meet keeps muted elements around for WebRTC
//      plumbing when it plays through Web Audio, so muted ones are skipped.
//   If neither gives anything for 8 s, raw receiver tracks are used instead.
//
// "Me" follows the sender track: addTrack / addTransceiver / replaceTrack
// patches plus a getSenders() sweep. This part is adapted from callAudioHook.ts
// of f3an/mova-flow-meet-recorder (Apache-2.0, see LICENSE-APACHE-mova-flow and
// NOTICE); this file is a modified version of that work.
//
// Talks to the isolated content script (meet-auto.js) over window.postMessage:
//   <- { source: 'mrec-ext',  type: 'start' | 'stop' | 'status' }
//   -> { source: 'mrec-page', type: 'started', startedAt }
//   -> { source: 'mrec-page', type: 'chunk', seq, data: ArrayBuffer }
//   -> { source: 'mrec-page', type: 'stopped' | 'dead', reason }
//   -> { source: 'mrec-page', type: 'status', ... }
//   -> { source: 'mrec-page', type: 'levels', me, others, sources, remote }   every 5 s
//   -> { source: 'mrec-page', type: 'alarm' | 'alarm-clear', kind: 'others-silent', ... }
//   <- { source: 'mrec-ext',  type: 'recollect' }   rebuild the "others" sources
//   <- { source: 'mrec-ext',  type: 'test', ... }    fault injection for test/e2e-fake-call.mjs
//
// Level metering: an AnalyserNode on each bus is read every METER_MS, so the
// recorder knows the peak and RMS of both channels and how long each has been
// digitally silent. The "others" channel being silent while the other side is
// audibly sending (RTCRtpReceiver source levels) means the capture path broke.
(() => {
  if (window.__mrecHooked) return;
  window.__mrecHooked = true;

  const FROM_EXT = 'mrec-ext';
  const TO_EXT = 'mrec-page';
  const TIMESLICE_MS = 2000;
  const BITRATE = 96_000;
  const FALLBACK_AFTER_MS = 8000;
  const METER_MS = 500;
  const METER_FFT = 32768; // 683 ms at 48 kHz: longer than a throttled 1 s timer misses little
  const SILENT_PEAK = 1e-4; // -80 dBFS; digital silence is exactly 0
  const LEVELS_POST_MS = 5000;
  const REMOTE_ACTIVE_LEVEL = 0.02; // RTCRtpSynchronizationSource.audioLevel, 0..1
  const REMOTE_ACTIVE_MS = 10_000; // this much remote speech during the silence = the capture is broken
  const SILENCE_RESTART_AFTER_MS = 60_000; // still silent this long after the alarm: ask for a new file
  let silenceAlarmMs = 180_000; // "others" silent this long while remote audio is live
  const test = { dropChunks: false, ignoreStarts: 0 }; // fault injection, see the 'test' message

  const log = (...a) => console.debug('[meet-recorder]', ...a);
  const post = (m, transfer = []) => window.postMessage({ source: TO_EXT, ...m }, location.origin, transfer);

  const nativeConnect = AudioNode.prototype.connect;
  const pcs = new Set(); // every RTCPeerConnection Meet creates
  const playedNodes = new Set(); // Meet nodes connected to a speaker output

  // ---------- state of one recording ----------
  let rec = null;
  // rec = { ctx, merger, meBus, othersBus, dest, recorder, seq, startedAt,
  //         meSource, meTrack, bridges: Map(node -> {dest, src}),
  //         elements: Map(trackId -> src), fallback: Map(trackId -> src),
  //         timer, stopping }

  let sentTrack = null; // the last audio track Meet attached to a sender

  // ---------- page patches (always on, cheap) ----------

  const NativePC = window.RTCPeerConnection;
  if (NativePC) {
    const Wrapped = new Proxy(NativePC, {
      construct(target, args, newTarget) {
        const pc = Reflect.construct(target, args, newTarget);
        pcs.add(pc);
        pc.addEventListener('connectionstatechange', () => {
          if (pc.connectionState === 'closed') pcs.delete(pc);
        });
        return pc;
      },
    });
    window.RTCPeerConnection = Wrapped;
    if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = Wrapped;

    const proto = NativePC.prototype;
    const nativeAddTrack = proto.addTrack;
    proto.addTrack = function (track, ...streams) {
      const sender = nativeAddTrack.call(this, track, ...streams);
      if (track?.kind === 'audio') noteSentTrack(track);
      return sender;
    };
    const nativeAddTransceiver = proto.addTransceiver;
    proto.addTransceiver = function (trackOrKind, init) {
      const t = nativeAddTransceiver.call(this, trackOrKind, init);
      if (typeof trackOrKind !== 'string' && trackOrKind?.kind === 'audio') noteSentTrack(trackOrKind);
      return t;
    };
  }
  if (window.RTCRtpSender) {
    const nativeReplace = RTCRtpSender.prototype.replaceTrack;
    RTCRtpSender.prototype.replaceTrack = function (track) {
      if (track?.kind === 'audio' || (track === null && this.track?.kind === 'audio')) noteSentTrack(track);
      return nativeReplace.call(this, track);
    };
  }

  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode && (!rec || this.context !== rec.ctx)) {
      playedNodes.add(this);
      if (rec) bridgeNode(this);
    }
    return nativeConnect.call(this, target, ...rest);
  };

  // ---------- me ----------

  function noteSentTrack(track) {
    sentTrack = track && track.readyState !== 'ended' ? track : null;
    if (rec) attachMe(sentTrack);
  }

  function attachMe(track) {
    if (!rec) return;
    if (rec.meTrack === track && rec.meSource) return;
    try { rec.meSource?.disconnect(); } catch {}
    rec.meSource = null;
    rec.meTrack = track;
    if (!track) return;
    rec.meSource = rec.ctx.createMediaStreamSource(new MediaStream([track]));
    nativeConnect.call(rec.meSource, rec.meBus);
    log('me: attached sender track', track.label || track.id);
  }

  function sweepSenders() {
    if (rec?.meTrack && rec.meTrack.readyState === 'live') return;
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      for (const s of pc.getSenders()) {
        if (s.track?.kind === 'audio' && s.track.readyState === 'live') {
          sentTrack = s.track;
          attachMe(s.track);
          return;
        }
      }
    }
  }

  // ---------- others ----------

  function bridgeNode(node) {
    if (!rec || rec.bridges.has(node)) return;
    const ctx = node.context;
    if (!ctx || ctx === rec.ctx || ctx.state === 'closed') return;
    try {
      const d = ctx.createMediaStreamDestination();
      nativeConnect.call(node, d);
      const src = rec.ctx.createMediaStreamSource(d.stream);
      nativeConnect.call(src, rec.othersBus);
      rec.bridges.set(node, { dest: d, src });
      log('others: bridged a Web Audio node', node.constructor?.name);
    } catch (err) {
      log('others: bridge failed', err?.message);
    }
  }

  function sweepElements() {
    if (!rec) return;
    const seen = new Set();
    for (const el of document.querySelectorAll('audio, video')) {
      const stream = el.srcObject;
      if (!(stream instanceof MediaStream) || el.muted || el.volume === 0) continue;
      for (const track of stream.getAudioTracks()) {
        if (track.readyState !== 'live' || track === rec.meTrack) continue;
        seen.add(track.id);
        if (rec.elements.has(track.id)) continue;
        try {
          const src = rec.ctx.createMediaStreamSource(new MediaStream([track]));
          nativeConnect.call(src, rec.othersBus);
          rec.elements.set(track.id, src);
          log('others: element track', track.id);
        } catch (err) {
          log('others: element failed', err?.message);
        }
      }
    }
    for (const [id, src] of rec.elements) {
      if (!seen.has(id)) {
        try { src.disconnect(); } catch {}
        rec.elements.delete(id);
      }
    }
  }

  function sweepFallback() {
    if (!rec) return;
    if (rec.forcedFallback) return; // the watchdog added raw receiver tracks on purpose: keep them
    const primary = rec.bridges.size + rec.elements.size;
    if (primary > 0 || performance.now() - rec.t0 < FALLBACK_AFTER_MS) {
      if (primary > 0) for (const src of rec.fallback.values()) { try { src.disconnect(); } catch {} }
      if (primary > 0) rec.fallback.clear();
      return;
    }
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      for (const r of pc.getReceivers()) {
        const t = r.track;
        if (t?.kind !== 'audio' || t.readyState !== 'live' || rec.fallback.has(t.id)) continue;
        const src = rec.ctx.createMediaStreamSource(new MediaStream([t]));
        nativeConnect.call(src, rec.othersBus);
        rec.fallback.set(t.id, src);
        log('others: fallback receiver track', t.id);
      }
    }
  }

  // ---------- levels and the silence watchdog ----------

  function newLevel() {
    return { peak: 0, sumSq: 0, n: 0, activeMs: 0, silentMs: 0, silentRunMs: 0, longestSilentMs: 0 };
  }

  const db = (x) => (x > 0 ? Math.max(-120, Math.round(200 * Math.log10(x)) / 10) : -120);

  function levelSummary(l) {
    const total = l.activeMs + l.silentMs;
    return {
      peakDb: db(l.peak),
      rmsDb: db(l.n ? Math.sqrt(l.sumSq / l.n) : 0),
      silentPct: total ? Math.round((1000 * l.silentMs) / total) / 10 : null,
      silentRunS: Math.round(l.silentRunMs / 1000),
      longestSilentS: Math.round(l.longestSilentMs / 1000),
    };
  }

  function levelReport(r) {
    return {
      me: levelSummary(r.levels.me),
      others: levelSummary(r.levels.others),
      sources: { me: Boolean(r.meTrack), bridges: r.bridges.size, elements: r.elements.size, fallback: r.fallback.size },
      remote: { ...r.remote },
    };
  }

  /** Reads the newest samples of one bus into its running peak / RMS / silence figures. */
  function readLevel(analyser, l, buf, samples, dtMs) {
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    let sumSq = 0;
    for (let i = buf.length - samples; i < buf.length; i++) {
      const v = buf[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sumSq += v * v;
    }
    if (peak > l.peak) l.peak = peak;
    l.sumSq += sumSq;
    l.n += samples;
    if (peak < SILENT_PEAK) {
      l.silentMs += dtMs;
      l.silentRunMs += dtMs;
      if (l.silentRunMs > l.longestSilentMs) l.longestSilentMs = l.silentRunMs;
    } else {
      l.activeMs += dtMs;
      l.silentRunMs = 0;
    }
  }

  /** Is the other side sending audible audio right now? From the receivers, not from our mix. */
  function readRemote() {
    let live = 0;
    let level = 0;
    let api = false;
    const now = Date.now();
    const perfNow = performance.now();
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      for (const r of pc.getReceivers()) {
        const t = r.track;
        if (t?.kind !== 'audio' || t.readyState !== 'live') continue;
        live += 1;
        try {
          for (const src of [...r.getSynchronizationSources(), ...r.getContributingSources()]) {
            api = true;
            // The timestamp clock differs between Chrome versions (epoch or page time).
            const age = Math.min(Math.abs(now - src.timestamp), Math.abs(perfNow - src.timestamp));
            if (age < 3000 && typeof src.audioLevel === 'number' && src.audioLevel > level) level = src.audioLevel;
          }
        } catch {}
      }
    }
    return { live, level: Math.round(level * 1000) / 1000, api };
  }

  function meterTick() {
    const r = rec;
    if (!r || r.stopping) return;
    const t = performance.now();
    const dt = Math.min(t - r.meterAt, 5000);
    r.meterAt = t;
    if (dt <= 0 || r.ctx.state !== 'running') return;
    const samples = Math.max(1, Math.min(METER_FFT, Math.round((dt / 1000) * r.ctx.sampleRate)));
    readLevel(r.meAnalyser, r.levels.me, r.meterBuf, samples, dt);
    readLevel(r.othersAnalyser, r.levels.others, r.meterBuf, samples, dt);

    const remote = readRemote();
    r.remote = { live: remote.live, level: remote.level, api: r.remote.api || remote.api };
    const w = r.watch;
    const silentRun = r.levels.others.silentRunMs;
    if (silentRun === 0) {
      w.remoteWhileSilentMs = 0;
      w.restartAsked = false;
      // Also once per recorder: an alarm raised by the previous file ends here.
      if (w.alarmAt || !w.soundSeen) post({ type: 'alarm-clear', kind: 'others-silent' });
      w.alarmAt = 0;
      w.soundSeen = true;
    } else {
      if (remote.level >= REMOTE_ACTIVE_LEVEL) w.remoteWhileSilentMs += dt;
      // The mic channel is never judged: the user is often muted.
      const heard = w.remoteWhileSilentMs >= REMOTE_ACTIVE_MS; // the other side talks, we record nothing
      const blind = !r.remote.api; // no source levels from this browser: fall back to "tracks are live"
      if (!w.alarmAt && remote.live > 0 && silentRun >= silenceAlarmMs && (heard || blind)) {
        w.alarmAt = t;
        recollect();
        post({ type: 'alarm', kind: 'others-silent', evidence: heard ? 'remote-audio' : 'tracks-live', silentS: Math.round(silentRun / 1000) });
      } else if (w.alarmAt && heard && !w.restartAsked && t - w.alarmAt >= Math.min(SILENCE_RESTART_AFTER_MS, silenceAlarmMs)) {
        // Re-collecting the sources did not bring the audio back: a new recorder might.
        w.restartAsked = true;
        post({ type: 'alarm', kind: 'others-silent', evidence: 'remote-audio', restart: true, silentS: Math.round(silentRun / 1000) });
      }
    }

    if (t - r.levelsPostedAt >= LEVELS_POST_MS) {
      r.levelsPostedAt = t;
      post({ type: 'levels', ...levelReport(r) });
    }
  }

  /** Rebuilds every "others" source from scratch, raw receiver tracks included. */
  function recollect() {
    if (!rec) return;
    for (const node of playedNodes) bridgeNode(node);
    sweepElements();
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      for (const r of pc.getReceivers()) {
        const t = r.track;
        if (t?.kind !== 'audio' || t.readyState !== 'live' || rec.fallback.has(t.id) || rec.elements.has(t.id)) continue;
        try {
          const src = rec.ctx.createMediaStreamSource(new MediaStream([t]));
          nativeConnect.call(src, rec.othersBus);
          rec.fallback.set(t.id, src);
        } catch {}
      }
    }
    rec.forcedFallback = true;
    log('others: sources re-collected', rec.bridges.size, rec.elements.size, rec.fallback.size);
  }

  // ---------- recording ----------

  async function start() {
    if (rec) return post({ type: 'started', startedAt: rec.startedAt, already: true });
    if (test.ignoreStarts > 0) {
      test.ignoreStarts -= 1;
      return; // test: the recorder never acknowledges this start
    }
    test.dropChunks = false;
    const ctx = new AudioContext({ sampleRate: 48000 });
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});

    const meBus = ctx.createGain();
    const othersBus = ctx.createGain();
    // A limiter on the others, so several loud voices never clip.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    const merger = ctx.createChannelMerger(2);
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    nativeConnect.call(meBus, merger, 0, 0);
    nativeConnect.call(othersBus, limiter);
    nativeConnect.call(limiter, merger, 0, 1);
    nativeConnect.call(merger, dest);
    // Meters read the buses before the limiter and the merger (unconnected
    // AnalyserNodes are pulled by the context on their own).
    const meter = (bus) => {
      const an = ctx.createAnalyser();
      an.fftSize = METER_FFT;
      an.smoothingTimeConstant = 0;
      nativeConnect.call(bus, an);
      return an;
    };
    const meAnalyser = meter(meBus);
    const othersAnalyser = meter(othersBus);

    const mimeType = ['audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(dest.stream, { mimeType, audioBitsPerSecond: BITRATE });

    rec = {
      ctx, meBus, othersBus, merger, dest, recorder,
      seq: 0, startedAt: Date.now(), t0: performance.now(),
      meSource: null, meTrack: null,
      bridges: new Map(), elements: new Map(), fallback: new Map(),
      timer: 0, stopping: false,
      meAnalyser, othersAnalyser, meterBuf: new Float32Array(METER_FFT),
      meterTimer: 0, meterAt: performance.now(), levelsPostedAt: 0,
      levels: { me: newLevel(), others: newLevel() },
      remote: { live: 0, level: 0, api: false },
      watch: { remoteWhileSilentMs: 0, alarmAt: 0, restartAsked: false },
    };
    const mine = rec;

    recorder.ondataavailable = async (e) => {
      if (!e.data || e.data.size === 0) return;
      // The number is taken before the await: it is the order MediaRecorder
      // produced the chunks in, not the order their bytes became readable.
      const seq = mine.seq++;
      const data = await e.data.arrayBuffer();
      if (test.dropChunks) return;
      post({ type: 'chunk', seq, data }, [data]);
    };
    recorder.onerror = (e) => {
      log('recorder error', e.error);
      finish('recorder-error', true);
    };
    recorder.onstop = () => {
      // The last ondataavailable resolves its arrayBuffer() asynchronously.
      setTimeout(() => post({ type: mine.dead ? 'dead' : 'stopped', reason: mine.reason }), 50);
    };

    attachMe(sentTrack);
    for (const node of playedNodes) bridgeNode(node);
    sweepElements();
    sweepSenders();

    rec.timer = setInterval(() => {
      if (!rec) return;
      if (rec.ctx.state === 'suspended') rec.ctx.resume().catch(() => {});
      if (rec.recorder.state !== 'recording' && !rec.stopping) return finish('recorder-died', true);
      sweepSenders();
      sweepElements();
      sweepFallback();
      for (const [node, b] of rec.bridges) {
        if (node.context.state === 'closed') {
          try { b.src.disconnect(); } catch {}
          rec.bridges.delete(node);
          playedNodes.delete(node);
        }
      }
    }, 1000);

    rec.meterTimer = setInterval(meterTick, METER_MS);

    recorder.start(TIMESLICE_MS);
    post({ type: 'started', startedAt: rec.startedAt, mimeType: recorder.mimeType });
    log('recording started', recorder.mimeType);
  }

  function finish(reason, dead = false) {
    const r = rec;
    if (!r || r.stopping) {
      if (!r) post({ type: 'stopped', reason: 'not-recording' });
      return;
    }
    r.stopping = true;
    r.dead = dead;
    r.reason = reason;
    clearInterval(r.timer);
    clearInterval(r.meterTimer);
    // The final level summary goes out before 'stopped', so the sidecar has it.
    post({ type: 'levels', final: true, ...levelReport(r) });
    try { if (r.recorder.state !== 'inactive') r.recorder.stop(); else r.recorder.onstop(); } catch { r.recorder.onstop?.(); }
    for (const { dest, src } of r.bridges.values()) {
      try { src.disconnect(); } catch {}
      try { dest.disconnect(); } catch {}
    }
    rec = null;
    // Close after the final chunk is out.
    setTimeout(() => r.ctx.close().catch(() => {}), 500);
    log('recording stopped:', reason);
  }

  function status() {
    const level = rec ? levelReport(rec) : null;
    post({
      type: 'status',
      recording: Boolean(rec),
      ctxState: rec?.ctx.state ?? null,
      recorderState: rec?.recorder.state ?? null,
      me: Boolean(rec?.meTrack),
      bridges: rec?.bridges.size ?? 0,
      elements: rec?.elements.size ?? 0,
      fallback: rec?.fallback.size ?? 0,
      peerConnections: [...pcs].filter((p) => p.connectionState === 'connected').length,
      level,
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== FROM_EXT) return;
    const { type } = event.data;
    if (type === 'start') start().catch((err) => post({ type: 'dead', reason: `start failed: ${err?.message}` }));
    else if (type === 'stop') finish(event.data.reason || 'stop');
    else if (type === 'status') status();
    else if (type === 'recollect') recollect();
    else if (type === 'test') {
      // Fault injection for the e2e test. Harmless in a real call: it can only
      // make this recorder fail in ways the watchdog is there to catch.
      const d = event.data;
      if (typeof d.dropChunks === 'boolean') test.dropChunks = d.dropChunks;
      if (typeof d.ignoreStarts === 'number') test.ignoreStarts = d.ignoreStarts;
      if (typeof d.silenceAlarmMs === 'number') silenceAlarmMs = d.silenceAlarmMs;
      if (typeof d.muteOthers === 'boolean' && rec) rec.othersBus.gain.value = d.muteOthers ? 0 : 1;
    }
  });
})();
