import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterMutedUtterances,
  formatTimestamp,
  renderTranscript,
  resolveSpeakers,
  utteranceChannel,
} from '../extension/src/transcript.js';

test('utteranceChannel uses explicit channel, then leading digits of speaker, else 2', () => {
  assert.equal(utteranceChannel({ channel: 1, speaker: '2A' }), 1);
  assert.equal(utteranceChannel({ channel: '2', speaker: 'A' }), 2);
  assert.equal(utteranceChannel({ speaker: '1A' }), 1);
  assert.equal(utteranceChannel({ speaker: '2B' }), 2);
  assert.equal(utteranceChannel({ speaker: 'A' }), 2);
  assert.equal(utteranceChannel({}), 2);
});

test('muted-mic filter drops low-confidence short channel-1 hallucinations when rmsDb <= -60', () => {
  const utterances = [
    { speaker: '1A', start: 0, end: 1000, text: 'uh', words: [{ text: 'uh' }], confidence: 0.3 }, // drop
    { speaker: '1A', start: 2000, end: 3000, text: 'yes', words: [{ text: 'yes' }], confidence: 0.5 }, // keep (conf >= 0.5)
    { speaker: '1A', start: 4000, end: 5000, text: 'two words', words: [{ text: 'two' }, { text: 'words' }], confidence: 0.2 }, // keep (>= 2 words)
    { speaker: '2A', start: 6000, end: 7000, text: 'hm', words: [{ text: 'hm' }], confidence: 0.1 }, // keep (channel 2)
  ];

  const muted = filterMutedUtterances(utterances, -60);
  assert.deepEqual(muted.map((u) => u.text), ['yes', 'two words', 'hm']);

  const unmuted = filterMutedUtterances(utterances, -35);
  assert.equal(unmuted.length, 4);
});

test('Rule 1 & Rule 2: channel 1 -> ownerName; single other participant -> all channel 2 labels', () => {
  const utterances = [
    { speaker: '1A', channel: 1, start: 1000, end: 3000, text: 'Hi Alice' },
    { speaker: '2A', channel: 2, start: 4000, end: 8000, text: 'Hey Alex' },
    { speaker: '2B', channel: 2, start: 9000, end: 12000, text: 'Also me on another voice cluster' },
  ];
  const meta = {
    participants: [
      { name: 'alex', first_s: 0, last_s: 60 }, // matches ownerName case-insensitively
      { name: 'You', first_s: 0, last_s: 60 },   // flagged self in turns
      { name: 'Alice', first_s: 0, last_s: 60 },
    ],
    turns: [{ name: 'You', start: 1, end: 3, self: true }],
  };

  const { labelMap } = resolveSpeakers(utterances, meta, { ownerName: 'Alex' });
  assert.equal(labelMap['1A'], 'Alex');
  assert.equal(labelMap['2A'], 'Alice');
  assert.equal(labelMap['2B'], 'Alice');
});

test('Rule 3: greedy caption overlap >= 20s one-to-one, zero-length turns count as 1s', () => {
  // 2A overlaps Bob by 25s (and Alice by 21s); 2B overlaps Alice by 22s; 2C overlaps Carol by 19s (< 20s).
  // Also test 20 turns of end == start (1s each) totaling 20s for 2D -> Dave.
  const daveTurns = Array.from({ length: 20 }, (_, i) => ({ name: 'Dave', start: 200 + i * 2, end: 200 + i * 2 }));
  const utterances = [
    { speaker: '2A', start: 0, end: 30_000, text: 'A speaking' },
    { speaker: '2B', start: 40_000, end: 70_000, text: 'B speaking' },
    { speaker: '2C', start: 100_000, end: 130_000, text: 'C speaking' },
    { speaker: '2D', start: 200_000, end: 250_000, text: 'D speaking' },
  ];
  const meta = {
    participants: [
      { name: 'Alice', first_s: 0, last_s: 300 },
      { name: 'Bob', first_s: 0, last_s: 300 },
      { name: 'Carol', first_s: 0, last_s: 300 },
      { name: 'Dave', first_s: 0, last_s: 300 },
    ],
    turns: [
      { name: 'You', start: 0, end: 30, self: true }, // ignored
      { name: 'Bob', start: 0, end: 25 },             // 25s with 2A (wins over Alice's 21s)
      { name: 'Alice', start: 0, end: 21 },           // 21s with 2A
      { name: 'Alice', start: 40, end: 62 },          // 22s with 2B
      { name: 'Carol', start: 100, end: 119 },        // 19s with 2C (< 20s threshold)
      ...daveTurns,                                   // 20 x 1s = 20s with 2D
    ],
  };

  const { labelMap } = resolveSpeakers(utterances, meta, { ownerName: 'Me' });
  assert.equal(labelMap['2A'], 'Bob');
  assert.equal(labelMap['2B'], 'Alice');
  assert.equal(labelMap['2D'], 'Dave');
  assert.equal(labelMap['2C'], 'Speaker A'); // fell through (< 20s overlap, all 4 participants cover 0..300 so Rule 4 does not uniquely fit)
});

test('Rule 4: unique time-window fit (+-30s) when more than one participant is free', () => {
  const utterances = [
    // Fits only Carol (100..200 with margin 70..230), outside Bob (0..50 -> -30..80) and Eve (300..400 -> 270..430)
    { speaker: '2A', start: 120_000, end: 180_000, text: 'Carol speaking' },
    // Fits only Eve (300..400)
    { speaker: '2B', start: 320_000, end: 360_000, text: 'Eve speaking' },
  ];
  const meta = {
    participants: [
      { name: 'Bob', first_s: 0, last_s: 50 },
      { name: 'Carol', first_s: 100, last_s: 200 },
      { name: 'Eve', first_s: 300, last_s: 400 },
    ],
    turns: [],
  };

  const { labelMap } = resolveSpeakers(utterances, meta, { ownerName: 'Me' });
  assert.equal(labelMap['2A'], 'Carol');
  assert.equal(labelMap['2B'], 'Eve');
});

test('Rule 4 does not assign when only one participant is free or two labels claim the same participant', () => {
  // Case A: 2 participants total, Alice assigned via Rule 3 -> only Bob free (not > 1 free).
  const caseA = resolveSpeakers(
    [
      { speaker: '2A', start: 0, end: 25_000, text: 'Alice' },
      { speaker: '2B', start: 100_000, end: 120_000, text: 'Mystery' },
    ],
    {
      participants: [
        { name: 'Alice', first_s: 0, last_s: 300 },
        { name: 'Bob', first_s: 90, last_s: 130 },
      ],
      turns: [{ name: 'Alice', start: 0, end: 25 }],
    },
  );
  assert.equal(caseA.labelMap['2A'], 'Alice');
  assert.equal(caseA.labelMap['2B'], 'Speaker A');

  // Case B: 2 labels both exclusively claim Carol -> neither assigned.
  const caseB = resolveSpeakers(
    [
      { speaker: '2X', start: 110_000, end: 140_000, text: 'First' },
      { speaker: '2Y', start: 150_000, end: 170_000, text: 'Second' },
    ],
    {
      participants: [
        { name: 'Bob', first_s: 0, last_s: 40 },
        { name: 'Carol', first_s: 100, last_s: 200 },
      ],
      turns: [],
    },
  );
  assert.equal(caseB.labelMap['2X'], 'Speaker A');
  assert.equal(caseB.labelMap['2Y'], 'Speaker B');
});

test('unnamed fallback assigns Speaker A, Speaker B in order of first speech', () => {
  const { labelMap } = resolveSpeakers(
    [
      { speaker: '2Z', start: 20_000, end: 25_000, text: 'Second to speak' },
      { speaker: '2A', start: 5_000, end: 10_000, text: 'First to speak' },
      { speaker: '2M', start: 40_000, end: 45_000, text: 'Third to speak' },
    ],
    { participants: [], turns: [] },
  );
  assert.equal(labelMap['2A'], 'Speaker A');
  assert.equal(labelMap['2Z'], 'Speaker B');
  assert.equal(labelMap['2M'], 'Speaker C');
});

test('markdown format renders header, metadata, time-ordered utterances and >1h timestamps', () => {
  const startedAt = new Date(2026, 11, 12, 14, 5).getTime();
  const transcript = {
    language_code: 'en',
    audio_duration: 3725,
    utterances: [
      { speaker: '2A', start: 3_725_000, end: 3_730_000, text: 'Wrapping up after an hour.' },
      { speaker: '1A', start: 5_000, end: 9_000, text: 'Welcome everyone.' },
      { speaker: '2A', start: 65_000, end: 70_000, text: 'Thanks for hosting.' },
    ],
  };
  const meta = {
    title: 'Weekly Sync',
    meetingCode: 'abc-defg-hij',
    startedAt,
    participants: [{ name: 'Alice', first_s: 0, last_s: 3800 }],
    turns: [],
  };

  assert.equal(formatTimestamp(5_000), '00:05');
  assert.equal(formatTimestamp(3_599_000), '59:59');
  assert.equal(formatTimestamp(3_600_000), '1:00:00');
  assert.equal(formatTimestamp(3_725_000), '1:02:05');

  const md = renderTranscript(transcript, meta, { ownerName: 'Alex' });
  assert.equal(
    md,
    [
      '# Weekly Sync',
      '2026-12-12 14:05 · 1:02:05 · en',
      '**Alex** `00:05` — Welcome everyone.',
      '**Alice** `01:05` — Thanks for hosting.',
      '**Alice** `1:02:05` — Wrapping up after an hour.',
    ].join('\n\n') + '\n',
  );
});

test('empty transcript renders header (falling back to meetingCode) and _No speech was recognised._', () => {
  const startedAt = new Date(2026, 0, 2, 9, 30).getTime();
  const md = renderTranscript(
    {
      language_code: 'en',
      audio_duration: 45,
      utterances: [
        // Dropped by muted-mic filter -> becomes empty transcript
        { speaker: '1A', start: 1000, end: 2000, text: 'uh', words: [{ text: 'uh' }], confidence: 0.2 },
      ],
    },
    {
      title: null,
      meetingCode: 'abc-defg-hij',
      startedAt,
      health: { levels: { me: { rmsDb: -75 } } },
    },
  );
  assert.equal(
    md,
    ['# abc-defg-hij', '2026-01-02 09:30 · 00:45 · en', '_No speech was recognised._'].join('\n\n') + '\n',
  );
});
