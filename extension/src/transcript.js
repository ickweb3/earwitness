// Pure speaker-naming and Markdown transcript rendering (no chrome.* APIs).

import { DEFAULT_OWNER_NAME } from './constants.js';

const MUTED_RMS_THRESHOLD_DB = -60;
const CAPTION_OVERLAP_MIN_S = 20;
const PARTICIPANT_MARGIN_S = 30;

/**
 * Channel of an utterance: its explicit `channel`, else the leading digits of
 * `speaker` (e.g. "1A" -> 1, "2B" -> 2), else 2.
 */
export function utteranceChannel(u) {
  if (u?.channel !== undefined && u?.channel !== null && u?.channel !== '') {
    const n = Number(u.channel);
    if (Number.isFinite(n)) return n;
  }
  const m = /^(\d+)/.exec(String(u?.speaker ?? ''));
  if (m) return Number(m[1]);
  return 2;
}

function wordCount(u) {
  if (Array.isArray(u?.words)) return u.words.length;
  return String(u?.text || '').trim().split(/\s+/).filter(Boolean).length;
}

/**
 * When the owner's mic was muted for the whole call (me.rmsDb <= -60),
 * drops low-confidence short hallucinations on channel 1 (< 2 words and confidence < 0.5).
 */
export function filterMutedUtterances(utterances, meRmsDb) {
  const list = Array.isArray(utterances) ? utterances : [];
  const muted = typeof meRmsDb === 'number' && Number.isFinite(meRmsDb) && meRmsDb <= MUTED_RMS_THRESHOLD_DB;
  if (!muted) return list.slice();
  return list.filter((u) => {
    if (utteranceChannel(u) !== 1) return true;
    const words = wordCount(u);
    const conf = typeof u?.confidence === 'number' ? u.confidence : 1;
    return !(words < 2 && conf < 0.5);
  });
}

function speakerLetter(index) {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

function labelOf(u) {
  const ch = utteranceChannel(u);
  const raw = u?.speaker;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') return String(raw);
  return String(ch);
}

/**
 * Resolves speaker names for every utterance using the 4 rules + fallback.
 * Returns { utterances: filtered sorted utterances, names: Map<utterance, string>, labelMap: Record<string, string> }.
 */
export function resolveSpeakers(rawUtterances, meta = {}, { ownerName = DEFAULT_OWNER_NAME } = {}) {
  const owner = String(ownerName || '').trim() || DEFAULT_OWNER_NAME;
  const meRmsDb = meta?.health?.levels?.me?.rmsDb ?? meta?.meRmsDb ?? null;
  const filtered = filterMutedUtterances(rawUtterances, meRmsDb)
    .slice()
    .sort((a, b) => (Number(a?.start) || 0) - (Number(b?.start) || 0));

  const turns = Array.isArray(meta?.turns) ? meta.turns : [];
  const participants = Array.isArray(meta?.participants) ? meta.participants : [];

  // Names identifying the owner (case-insensitive): ownerName + any caption turn flagged `self`.
  const selfNames = new Set([owner.toLowerCase()]);
  for (const t of turns) {
    if (t?.self && t?.name) selfNames.add(String(t.name).trim().toLowerCase());
  }

  // Others seen on the page = participants minus the owner.
  const others = [];
  const seenOther = new Set();
  for (const p of participants) {
    const name = String(p?.name || '').trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    if (selfNames.has(lower) || seenOther.has(lower)) continue;
    seenOther.add(lower);
    others.push({
      name,
      first_s: typeof p.first_s === 'number' ? p.first_s : null,
      last_s: typeof p.last_s === 'number' ? p.last_s : null,
    });
  }

  // Group channel-2 (non-channel-1) utterances by speaker label.
  const labelMap = Object.create(null);
  const ch2Labels = new Map(); // label -> { utterances: [], firstMs, firstS, lastS }

  for (const u of filtered) {
    const ch = utteranceChannel(u);
    const label = labelOf(u);
    if (ch === 1) {
      // Rule 1: every label on channel 1 -> ownerName.
      labelMap[label] = owner;
      continue;
    }
    const startMs = Number(u?.start) || 0;
    const endMs = Number(u?.end) || startMs;
    const startS = startMs / 1000;
    const endS = endMs / 1000;
    let info = ch2Labels.get(label);
    if (!info) {
      info = { utterances: [], firstMs: startMs, firstS: startS, lastS: endS };
      ch2Labels.set(label, info);
    }
    info.utterances.push({ startS, endS });
    if (startMs < info.firstMs) info.firstMs = startMs;
    if (startS < info.firstS) info.firstS = startS;
    if (endS > info.lastS) info.lastS = endS;
  }

  const assignedCh2 = new Map(); // label -> name
  const usedNames = new Set(); // lowercased

  // Rule 2: exactly one other person seen on the page -> every channel-2 label is that person.
  if (others.length === 1) {
    for (const label of ch2Labels.keys()) {
      assignedCh2.set(label, others[0].name);
    }
    usedNames.add(others[0].name.toLowerCase());
  } else {
    // Rule 3: caption turns that are not `self`.
    const otherTurns = turns
      .filter((t) => t && !t.self && t.name && String(t.name).trim())
      .map((t) => {
        const start = Number(t.start) || 0;
        const rawEnd = Number(t.end);
        const end = !Number.isFinite(rawEnd) || rawEnd <= start ? start + 1 : rawEnd;
        return { name: String(t.name).trim(), start, end };
      });

    if (otherTurns.length > 0) {
      // Group turns by canonical display name (case-insensitive).
      const turnsByName = new Map(); // lower -> { display, intervals }
      for (const t of otherTurns) {
        const lower = t.name.toLowerCase();
        let entry = turnsByName.get(lower);
        if (!entry) {
          entry = { display: t.name, intervals: [] };
          turnsByName.set(lower, entry);
        }
        entry.intervals.push(t);
      }

      const candidates = [];
      for (const [label, info] of ch2Labels) {
        if (assignedCh2.has(label)) continue;
        for (const [lower, { display, intervals }] of turnsByName) {
          let overlap = 0;
          for (const u of info.utterances) {
            for (const t of intervals) {
              const ov = Math.min(u.endS, t.end) - Math.max(u.startS, t.start);
              if (ov > 0) overlap += ov;
            }
          }
          if (overlap >= CAPTION_OVERLAP_MIN_S) {
            candidates.push({ label, lower, display, overlap, firstMs: info.firstMs });
          }
        }
      }
      candidates.sort((a, b) => b.overlap - a.overlap || a.firstMs - b.firstMs || a.display.localeCompare(b.display));
      for (const c of candidates) {
        if (assignedCh2.has(c.label) || usedNames.has(c.lower)) continue;
        assignedCh2.set(c.label, c.display);
        usedNames.add(c.lower);
      }
    }

    // Rule 4: still-unnamed label fits a still-free participant within [first_s - 30, last_s + 30].
    const freeParticipants = others.filter(
      (p) => !usedNames.has(p.name.toLowerCase()) && p.first_s !== null && p.last_s !== null,
    );
    if (freeParticipants.length > 1) {
      const claims = new Map(); // participantName -> label[]
      for (const [label, info] of ch2Labels) {
        if (assignedCh2.has(label)) continue;
        const matching = freeParticipants.filter(
          (p) => info.firstS >= p.first_s - PARTICIPANT_MARGIN_S && info.lastS <= p.last_s + PARTICIPANT_MARGIN_S,
        );
        if (matching.length === 1) {
          const pName = matching[0].name;
          if (!claims.has(pName)) claims.set(pName, []);
          claims.get(pName).push(label);
        }
      }
      for (const [pName, claimants] of claims) {
        if (claimants.length === 1) {
          assignedCh2.set(claimants[0], pName);
          usedNames.add(pName.toLowerCase());
        }
      }
    }
  }

  // Fallback: still unnamed -> "Speaker A", "Speaker B"... in order of first speech.
  const unnamed = [...ch2Labels.entries()]
    .filter(([label]) => !assignedCh2.has(label))
    .sort((a, b) => a[1].firstMs - b[1].firstMs || a[0].localeCompare(b[0]));
  unnamed.forEach(([label], idx) => {
    assignedCh2.set(label, `Speaker ${speakerLetter(idx)}`);
  });

  for (const [label, name] of assignedCh2) {
    labelMap[label] = name;
  }

  const names = new Map();
  for (const u of filtered) {
    const ch = utteranceChannel(u);
    const label = labelOf(u);
    names.set(u, ch === 1 ? owner : assignedCh2.get(label));
  }

  return { utterances: filtered, names, labelMap };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Formats milliseconds as `mm:ss`, or `h:mm:ss` once >= 1 hour. */
export function formatTimestamp(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${pad2(m)}:${pad2(s)}`;
}

function formatLocalDateTime(startedAt) {
  if (!startedAt) return null;
  const d = startedAt instanceof Date ? startedAt : new Date(startedAt);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  const totalSec = Math.round(seconds);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`;
  return `${pad2(m)}:${pad2(s)}`;
}

/**
 * Renders a completed AssemblyAI transcript + sidecar metadata into Markdown.
 */
export function renderTranscript(transcript, meta = {}, { ownerName = DEFAULT_OWNER_NAME } = {}) {
  const heading = String(meta?.title || '').trim() || String(meta?.meetingCode || '').trim() || 'Meeting';
  const dateStr = formatLocalDateTime(meta?.startedAt);
  const durationSec =
    typeof transcript?.audio_duration === 'number' && Number.isFinite(transcript.audio_duration)
      ? transcript.audio_duration
      : typeof meta?.durationMs === 'number' && Number.isFinite(meta.durationMs)
        ? meta.durationMs / 1000
        : null;
  const durationStr = formatDuration(durationSec);
  const langStr = String(transcript?.language_code || '').trim() || null;
  const metaLine = [dateStr, durationStr, langStr].filter(Boolean).join(' · ');

  const { utterances, names } = resolveSpeakers(transcript?.utterances || [], meta, { ownerName });

  const blocks = [`# ${heading}`];
  if (metaLine) blocks.push(metaLine);

  const nonEmpty = utterances.filter((u) => String(u?.text || '').trim());
  if (nonEmpty.length === 0) {
    blocks.push('_No speech was recognised._');
    return `${blocks.join('\n\n')}\n`;
  }

  for (const u of nonEmpty) {
    const speaker = names.get(u) || 'Speaker';
    const ts = formatTimestamp(u.start);
    const text = String(u.text).trim();
    blocks.push(`**${speaker}** \`${ts}\` — ${text}`);
  }

  return `${blocks.join('\n\n')}\n`;
}
