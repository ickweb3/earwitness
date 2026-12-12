// Content script on meet.google.com (isolated world). It:
//   - detects joining and leaving a call (hang-up button present / gone),
//   - starts and stops the page recorder (page-hook.js) on its own when
//     "Record calls automatically" is on,
//   - relays the recorder's chunks to the offscreen document (OPFS writer),
//   - logs who spoke when from Meet's captions into chrome.storage.local, so
//     the service worker can save "<file>.json" next to the audio,
//   - watches the recording: no 'started' answer, no chunks, chunks lost on the
//     way to the file, the others' channel silent while they talk. A problem is
//     shown as a banner in this page (and a notification + a "!" on the toolbar
//     icon through the service worker), the broken file is closed and a new one
//     is started with backoff. What happened goes into the file's health block.
//
// Meet markup is not a public API. All selectors live in SEL with ordered
// fallbacks (dated). If they break, audio still records; only the names file
// stays empty, or auto start stops working and the popup button remains.
(() => {
  if (window.__mrecContent) return;
  window.__mrecContent = true;

  const FROM_PAGE = 'mrec-page';
  const TO_PAGE = 'mrec-ext';
  const POLL_MS = 1000;
  const HITS_TO_START = 2;
  const MISSES_TO_END = 3;
  const NAMES_FLUSH_MS = 10_000;

  // Observed in Meet, Oct–Nov 2026 (cross-checked with mova-flow, OwnTape,
  // transcriptonic, CorneiZeR). Most stable first.
  const SEL = {
    inCall: ['[jsname="CQylAd"]', 'button[aria-label*="leave call" i]', 'button[aria-label*="покинуть" i]', 'button[aria-label*="вийти" i]'],
    inCallIcon: 'call_end', // Material icon ligature of the hang-up button, any UI language
    captionsButton: ['button[jsname="RrG0hf"]', 'button[jslog^="211197"]'],
    captionsIcon: ['closed_caption_off'],
    captionRegion: [
      'div[role="region"][jscontroller="KPn5nb"]',
      'div[jsname="dsyhDe"]',
      'div[role="region"][aria-label="Captions" i]',
      'div[jsname="xySENc"][aria-live="polite"]',
    ],
  };
  const SELF_LABELS = new Set(['you', 'вы', 'ви', 'ty', 'du', 'vous', 'tú', 'tu', 'voi', 'jij', 'você', 'sen', 'siz']);

  const q = (list) => {
    for (const s of list) {
      const el = document.querySelector(s);
      if (el) return el;
    }
    return null;
  };
  const byIcon = (text) => {
    for (const el of document.querySelectorAll('i, span.google-symbols, .google-symbols, .material-icons-extended')) {
      if (el.textContent.trim() === text) return el;
    }
    return null;
  };

  const inCall = () => Boolean(q(SEL.inCall) || byIcon(SEL.inCallIcon));

  // ---------- settings ----------
  let settings = { autoRecord: true, captionNames: true };
  const loadSettings = async () => {
    const { settings: s = {} } = await chrome.storage.local.get('settings');
    settings = { autoRecord: s.autoRecord ?? true, captionNames: s.captionNames ?? true };
  };
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) loadSettings();
  });

  // ---------- session ----------
  // One session = one file. A call can have several (the watchdog restarts the
  // recorder into a new file); `call` counts them and carries the events that
  // happened between sessions into the next file's health block.
  const ACK_TIMEOUT_MS = 10_000; // page recorder must answer 'started' within this
  const CHUNK_TIMEOUT_MS = 15_000; // chunks arrive every 2 s; this long without one = broken
  const RETRY_BASE_MS = 2000; // start retry backoff: 2, 4, 8 ... 60 s
  const RETRY_MAX_MS = 60_000;
  const HEALTHY_CHUNKS = 5; // this many chunks written = the session works, backoff resets
  const HEALTH_FLUSH_MS = 10_000;

  let session = null;
  // session = { opfsName, trigger, askedAt, startedAt, lastChunkAt, chunks, sent, sendFailures,
  //             missing, levels, events, stopped, resolveStopped, failing }
  let call = newCall();
  let userStopped = false; // the user stopped from the popup: no auto restart in this call
  let starting = false;
  let ending = false;
  let orphaned = false; // the extension was reloaded under this page
  let hits = 0;
  let misses = 0;
  let wasInCall = false;
  let nextStartAt = 0;
  let startAttempt = 0;

  function newCall() {
    return { sessions: 0, startFailures: 0, silenceRestarts: 0, pendingEvents: [] };
  }

  const send = (msg) => chrome.runtime.sendMessage(msg);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function toPage(type, extra = {}) {
    window.postMessage({ source: TO_PAGE, type, ...extra }, location.origin);
  }

  function b64(buffer) {
    const bytes = new Uint8Array(buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  // ---------- alerts: banner in the page, notification and icon via the service worker ----------
  const alerts = new Map(); // kind -> text
  let bannerHidden = false;

  function renderBanner() {
    let el = document.getElementById('mrec-banner');
    if (alerts.size === 0 || bannerHidden || !document.body) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'mrec-banner';
      el.setAttribute('role', 'alert');
      el.style.cssText = [
        'position:fixed', 'top:12px', 'left:50%', 'transform:translateX(-50%)', 'z-index:2147483647',
        'display:flex', 'align-items:center', 'gap:12px', 'max-width:min(720px,90vw)',
        'padding:10px 12px 10px 16px', 'border-radius:8px', 'background:#B3261E', 'color:#fff',
        'font:500 14px/20px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
        'box-shadow:0 4px 16px rgba(0,0,0,.35)',
      ].join(';');
      const text = document.createElement('span');
      text.id = 'mrec-banner-text';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = '×';
      close.setAttribute('aria-label', 'Hide');
      close.style.cssText = 'all:unset;cursor:pointer;font:400 20px/20px system-ui;padding:0 4px;color:#fff';
      close.addEventListener('click', () => {
        bannerHidden = true;
        renderBanner();
      });
      el.append(text, close);
      document.body.appendChild(el);
    }
    el.dataset.kinds = [...alerts.keys()].join(' ');
    el.firstChild.textContent = `Meet Recorder: ${[...alerts.values()].join(' ')}`;
  }

  /** Makes a problem visible: banner here, notification + toolbar icon from the service worker. */
  function raise(kind, text) {
    const known = alerts.get(kind) === text;
    alerts.set(kind, text);
    if (!known) bannerHidden = false;
    renderBanner();
    if (!known && !orphaned) send({ target: 'sw', type: 'watchdog', state: 'raise', kind, text, opfsName: session?.opfsName || null }).catch(() => {});
  }

  function clear(...kinds) {
    for (const kind of kinds.length ? kinds : [...alerts.keys()]) {
      if (!alerts.delete(kind)) continue;
      if (!orphaned) send({ target: 'sw', type: 'watchdog', state: 'clear', kind }).catch(() => {});
    }
    renderBanner();
  }

  /** Records a watchdog event for the health block of the current (or next) file. */
  function note(kind, detail) {
    const s = session;
    const ev = { kind, at: Date.now(), at_s: s?.startedAt ? Math.round((Date.now() - s.startedAt) / 1000) : null };
    if (detail) ev.detail = String(detail).slice(0, 200);
    (s ? s.events : call.pendingEvents).push(ev);
    console.warn('[meet-recorder] watchdog:', kind, detail || '');
  }

  function scheduleRetry() {
    startAttempt += 1;
    nextStartAt = Date.now() + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (startAttempt - 1));
  }

  function becameOrphan() {
    if (orphaned) return;
    orphaned = true;
    toPage('stop', { reason: 'extension-reloaded' });
    alerts.clear();
    alerts.set('orphaned', 'the extension was reloaded, this call is NOT being recorded. Reload this tab.');
    bannerHidden = false;
    renderBanner();
  }

  const isOrphanError = (err) => /context invalidated|receiving end does not exist/i.test(String(err?.message || err));

  async function flushHealth(s = session) {
    if (!s || orphaned) return;
    const health = {
      startedAt: s.startedAt || null,
      trigger: s.trigger,
      startAttempts: s.startAttempts,
      restarts: s.index, // recorder sessions in this call before this file
      ackMs: s.startedAt ? s.ackMs : null,
      chunksSent: s.sent,
      sendFailures: s.sendFailures,
      watchdog: s.events,
      levels: s.levels ? { me: s.levels.me, others: s.levels.others } : null,
      sources: s.levels?.sources || null,
      remote: s.levels?.remote || null,
    };
    await chrome.storage.local.set({ [`health:${s.opfsName}`]: health }).catch(() => {});
  }

  async function startSession(trigger) {
    if (session || starting || ending || orphaned) return;
    starting = true;
    try {
      const res = await send({ target: 'sw', type: 'pageStart', trigger });
      if (!res?.ok) throw new Error(res?.error || 'no answer');
      const { opfsName } = res.data;
      let resolveStopped;
      const stopped = new Promise((r) => (resolveStopped = r));
      session = {
        opfsName, trigger, askedAt: Date.now(), startedAt: 0, ackMs: null, lastChunkAt: 0,
        chunks: 0, sent: 0, sendFailures: 0, missing: 0, levels: null,
        index: call.sessions, startAttempts: startAttempt + 1,
        events: call.pendingEvents, stopped, resolveStopped, failing: false,
      };
      call.sessions += 1;
      call.pendingEvents = [];
      toPage('start');
    } catch (err) {
      if (isOrphanError(err)) return becameOrphan();
      console.warn('[meet-recorder] could not start:', err);
      call.startFailures += 1;
      note('start-failed', err?.message || err);
      scheduleRetry();
      raise('start-failed', `recording did not start (${String(err?.message || err).slice(0, 120)}). Retrying.`);
    } finally {
      starting = false;
    }
  }

  /** Stops the page recorder, waits for its last chunk, saves names. */
  async function stopPage(reason) {
    const s = session;
    if (!s) return;
    toPage('stop', { reason });
    await Promise.race([s.stopped, new Promise((r) => setTimeout(r, 5000))]);
    captions.stop();
    await captions.flush(s.opfsName);
    await people.stop();
    await flushHealth(s);
    if (session === s) session = null;
  }

  async function endSession(reason) {
    const s = session;
    if (!s || ending) return;
    ending = true;
    try {
      await stopPage(reason);
      // A session that never produced a chunk has nothing to save: drop it
      // instead of leaving an "empty recording" failure behind.
      const type = s.chunks === 0 ? 'pageAbort' : 'pageEnd';
      if (s.chunks === 0) {
        // No file comes out of it: its events belong to the next file of this call.
        call.pendingEvents.push(...s.events);
        call.sessions -= 1;
      }
      await send({ target: 'sw', type, opfsName: s.opfsName, reason }).catch(() => {});
    } finally {
      ending = false;
    }
  }

  /** The watchdog found this session broken: make it visible, close the file, retry with backoff. */
  function fail(kind, text) {
    const s = session;
    if (!s || s.failing) return;
    s.failing = true;
    note(kind, text);
    raise(kind, `${text} Restarting into a new file.`);
    scheduleRetry();
    // Nothing more will come from a recorder that is dead or mute; the other
    // cases wait for its last chunk as a normal stop does.
    if (kind === 'no-ack' || kind === 'no-chunks' || kind === 'recorder-died') s.resolveStopped();
    endSession(`watchdog: ${kind}`);
  }

  function watchdogTick() {
    const s = session;
    if (!s || s.failing || ending) return;
    const now = Date.now();
    if (!s.startedAt) {
      if (now - s.askedAt > ACK_TIMEOUT_MS) fail('no-ack', 'the recorder did not start.');
    } else if (now - (s.lastChunkAt || s.startedAt) > CHUNK_TIMEOUT_MS) {
      fail('no-chunks', `no audio data for ${Math.round((now - (s.lastChunkAt || s.startedAt)) / 1000)} s.`);
    }
  }

  /** One chunk to the OPFS writer, with a short retry; the writer answers with its gap count. */
  async function sendChunk(s, seq, data) {
    const msg = { target: 'offscreen', type: 'pageChunk', opfsName: s.opfsName, seq, b64: b64(data) };
    s.sent += 1;
    let lastErr = 'no answer';
    for (let i = 0; i < 3; i++) {
      try {
        const res = await send(msg);
        if (res?.ok) {
          s.chunks += 1;
          if (s.chunks === HEALTHY_CHUNKS) {
            startAttempt = 0;
            clear('start-failed', 'no-ack', 'no-chunks', 'writer-lost', 'chunk-gap', 'recorder-died');
          }
          if ((res.missing || 0) > s.missing) {
            s.missing = res.missing;
            fail('chunk-gap', `${res.missing} audio chunk(s) were lost.`);
          }
          return;
        }
        lastErr = res?.error || 'no answer';
        if (/no session|write error/i.test(lastErr)) break; // the writer cannot take this file any more
      } catch (err) {
        if (/context invalidated/i.test(String(err?.message || err))) return becameOrphan();
        lastErr = String(err?.message || err);
      }
      await sleep(400 * (i + 1));
    }
    s.sendFailures += 1;
    if (session === s) fail('writer-lost', `audio is not reaching the file (${lastErr.slice(0, 80)}).`);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== FROM_PAGE) return;
    const m = event.data;
    const s = session;
    if (m.type === 'started' && s) {
      s.startedAt = m.startedAt;
      s.ackMs = Date.now() - s.askedAt;
      people.start(s.startedAt, s.opfsName);
      if (settings.captionNames) captions.start(s.startedAt);
      flushHealth(s);
    } else if (m.type === 'chunk' && s) {
      s.lastChunkAt = Date.now();
      sendChunk(s, m.seq, m.data);
    } else if (m.type === 'levels' && s) {
      s.levels = { me: m.me, others: m.others, sources: m.sources, remote: m.remote };
    } else if (m.type === 'alarm' && s) {
      if (m.restart) {
        if (call.silenceRestarts < 1) {
          call.silenceRestarts += 1;
          fail('others-silent', `still no sound from the other participants after ${m.silentS} s.`);
        }
      } else {
        note('others-silent', `${m.silentS} s, ${m.evidence}`);
        const span = m.silentS >= 60 ? `${Math.round(m.silentS / 60)} min` : `${m.silentS} s`;
        raise('others-silent', `no sound from the other participants for ${span}. If someone is talking, reload this tab.`);
      }
    } else if (m.type === 'alarm-clear') {
      clear(m.kind);
    } else if (m.type === 'stopped' && s) {
      s.resolveStopped();
    } else if (m.type === 'dead' && s) {
      // The recorder died mid-call: close this file; the tick starts a new one
      // (at once the first time, then with backoff).
      console.warn('[meet-recorder] recorder died:', m.reason);
      fail('recorder-died', `the recorder stopped (${String(m.reason).slice(0, 80)}).`);
    } else if (m.type === 'status') {
      console.info('[meet-recorder] status', m);
    }
  });

  // From the service worker: the popup's Stop, or "status".
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.target !== 'content') return false;
    (async () => {
      if (msg.type === 'stopPage') {
        userStopped = msg.byUser ? true : userStopped;
        await stopPage(msg.reason || 'stop');
        if (msg.byUser) clear();
        sendResponse({ ok: true });
      } else if (msg.type === 'startPage') {
        userStopped = false;
        await startSession('manual');
        sendResponse({ ok: Boolean(session) });
      } else if (msg.type === 'inCall') {
        sendResponse({ ok: true, inCall: inCall() });
      } else {
        sendResponse({ ok: false });
      }
    })();
    return true;
  });

  // ---------- join / leave ----------
  async function tick() {
    if (orphaned) return;
    if (!chrome.runtime?.id) return becameOrphan();
    const now = inCall();
    if (now) {
      misses = 0;
      hits += 1;
      if (!wasInCall && hits >= HITS_TO_START) {
        wasInCall = true;
        userStopped = false;
        call = newCall();
        startAttempt = 0;
        nextStartAt = 0;
      }
      if (!wasInCall) return;
      watchdogTick();
      // Start, and start again after a failure, for as long as the call lasts:
      // one failed attempt on the join edge must not cost the whole call.
      if (!session && !starting && !ending && settings.autoRecord && !userStopped && Date.now() >= nextStartAt) {
        startSession(call.sessions === 0 && startAttempt === 0 ? 'auto' : call.sessions === 0 ? 'retry' : 'restart');
      }
    } else {
      hits = 0;
      if (!wasInCall) return;
      misses += 1;
      if (misses >= MISSES_TO_END) {
        wasInCall = false;
        misses = 0;
        await endSession('left-call');
        clear();
      }
    }
  }
  setInterval(() => session?.startedAt && flushHealth(), HEALTH_FLUSH_MS);
  window.addEventListener('pagehide', () => {
    if (session) toPage('stop', { reason: 'pagehide' });
  });

  // ---------- participants (who was in the call, from the page) ----------
  // Every [data-participant-id] element is a person: video tiles (name in a
  // span.notranslate) and rows of the People panel (name in aria-label).
  // Checked 2026-12-04 in a two-account test call. Large calls show only some
  // tiles, so people who never appear on screen are missed unless the panel
  // is open at some point.
  const people = (() => {
    const PEOPLE_POLL_MS = 5000;
    let seen = new Map(); // name -> { first, last }
    let startedAt = 0;
    let opfsName = null;
    let timer = 0;
    let flushTimer = 0;
    const isIcon = (t) => /^[a-z_]+$/.test(t);
    const nameOf = (el) => {
      const aria = el.getAttribute('aria-label');
      if (aria && !isIcon(aria) && aria.length <= 80) return aria.trim();
      for (const sp of el.querySelectorAll('span.notranslate')) {
        const t = sp.textContent.trim();
        if (t && !isIcon(t) && t.length <= 80) return t;
      }
      return null;
    };
    const scan = () => {
      const t = Math.round((Date.now() - startedAt) / 1000);
      for (const el of document.querySelectorAll('[data-participant-id]')) {
        const name = nameOf(el);
        if (!name) continue;
        const p = seen.get(name);
        if (p) p.last = t;
        else seen.set(name, { first: t, last: t });
      }
    };
    const flush = async () => {
      if (!opfsName) return;
      const list = [...seen].map(([name, v]) => ({ name, first_s: v.first, last_s: v.last }));
      await chrome.storage.local.set({ [`people:${opfsName}`]: list }).catch(() => {});
    };
    return {
      start(at, name) {
        this.stop();
        seen = new Map();
        startedAt = at;
        opfsName = name;
        scan();
        timer = setInterval(scan, PEOPLE_POLL_MS);
        flushTimer = setInterval(flush, 30_000);
      },
      async stop() {
        if (!timer) return;
        scan();
        clearInterval(timer);
        clearInterval(flushTimer);
        timer = 0;
        await flush();
      },
    };
  })();

  // ---------- captions -> names timeline ----------
  const captions = (() => {
    let turns = [];
    let byBlock = new WeakMap();
    let observer = null;
    let startedAt = 0;
    let enabledByUs = false;
    let flushTimer = 0;
    let dirty = false;

    const region = () => {
      const r = q(SEL.captionRegion);
      if (r) return r;
      // Structural fallback: a role=region whose children have an avatar header.
      for (const el of document.querySelectorAll('div[role="region"]')) {
        if (el.querySelector(':scope > div > div img')) return el;
      }
      return null;
    };
    const captionsButton = () => {
      const b = q(SEL.captionsButton);
      if (b) return b;
      for (const icon of SEL.captionsIcon) {
        const i = byIcon(icon);
        if (i) return i.closest('button');
      }
      return null;
    };
    const readBlock = (block) => {
      const header = block.firstElementChild;
      const body = block.lastElementChild;
      if (!header || !body || header === body || !header.querySelector('img')) return null;
      const name = header.innerText.trim();
      const text = body.innerText.trim();
      return name ? { name, text } : null;
    };
    const scan = () => {
      const r = region();
      if (!r) return;
      const t = Math.round((Date.now() - startedAt) / 100) / 10;
      for (const block of r.children) {
        const read = readBlock(block);
        if (!read || !read.text) continue;
        const seen = byBlock.get(block);
        if (!seen) {
          const turn = { name: read.name, start: t, end: t };
          if (SELF_LABELS.has(read.name.toLowerCase())) turn.self = true;
          turns.push(turn);
          byBlock.set(block, { turn, text: read.text });
          dirty = true;
        } else if (seen.text !== read.text) {
          seen.text = read.text;
          seen.turn.end = t;
          dirty = true;
        }
      }
    };
    let current = null;
    return {
      start(at) {
        this.stop();
        turns = [];
        byBlock = new WeakMap();
        startedAt = at;
        enabledByUs = false;
        current = session?.opfsName || null;
        // Blocks already on screen belong to before the recording.
        const r = region();
        for (const block of r ? r.children : []) {
          const read = readBlock(block);
          if (read) byBlock.set(block, { turn: { name: read.name, start: 0, end: 0 }, text: read.text });
        }
        if (!r) {
          const b = captionsButton();
          if (b) {
            b.click();
            enabledByUs = true;
          }
        }
        observer = new MutationObserver(scan);
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        flushTimer = setInterval(() => dirty && current && this.flush(current), NAMES_FLUSH_MS);
      },
      stop() {
        if (!observer) return;
        scan();
        observer.disconnect();
        observer = null;
        clearInterval(flushTimer);
        if (enabledByUs && region()) captionsButton()?.click();
        enabledByUs = false;
      },
      async flush(opfsName) {
        dirty = false;
        if (!opfsName) return;
        await chrome.storage.local.set({ [`names:${opfsName}`]: { startedAt, turns } }).catch(() => {});
      },
    };
  })();

  loadSettings().then(() => setInterval(tick, POLL_MS));
})();
