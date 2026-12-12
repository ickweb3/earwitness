// Unit test of the offscreen writer's chunk ordering (offscreen.js: pageChunk / drainChunks).
// The code is cut out of offscreen.js and run with a fake writer, so it tests what ships.
//   node tests/chunk-order.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const src = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../extension/src/offscreen.js'), 'utf8');
const from = src.indexOf('const GAP_WAIT_MS');
const to = src.indexOf('/** Drops a recording');
assert.ok(from > 0 && to > from, 'offscreen.js layout changed: update the markers in this test');
const b64From = src.indexOf('function b64ToBuffer');
const b64To = src.indexOf('function writeChunk');

let now = 0;
const sandbox = { performance: { now: () => now }, console: { error() {} }, atob: (s) => Buffer.from(s, 'base64').toString('binary') };
const code = `${src.slice(from, b64From)}${src.slice(b64From, b64To)}${src.slice(b64To, to)}; return { pageSessions, pageChunk, drainChunks, chunkStats };`;
const make = () => new Function(...Object.keys(sandbox), code)(...Object.values(sandbox));

function session(api) {
  const written = [];
  const s = {
    opfsName: 'f', writeQueue: Promise.resolve(), bytes: 0, chunks: 0, lastChunkAt: 0, finishing: null, writeError: null,
    expected: 0, held: new Map(), received: 0, missing: 0, duplicates: 0, outOfOrder: 0, writeErrors: 0, gaps: [],
    writer: { write: async (buf) => { written.push(Buffer.from(buf).toString()); return { bytes: 0 }; } },
  };
  api.pageSessions.set('f', s);
  return { s, written };
}
const chunk = (seq) => ({ opfsName: 'f', seq, b64: Buffer.from(`c${seq}`).toString('base64') });

// 1. in order
{
  const api = make(); const { s, written } = session(api);
  for (const n of [0, 1, 2]) assert.equal(api.pageChunk(chunk(n)).ok, true);
  await s.writeQueue;
  assert.deepEqual(written, ['c0', 'c1', 'c2']);
  assert.deepEqual([s.missing, s.outOfOrder, s.duplicates], [0, 0, 0]);
}
// 2. out of order: written in sequence order, nothing missing
{
  const api = make(); const { s, written } = session(api);
  for (const n of [0, 2, 1, 3]) api.pageChunk(chunk(n));
  await s.writeQueue;
  assert.deepEqual(written, ['c0', 'c1', 'c2', 'c3']);
  assert.deepEqual([s.missing, s.outOfOrder], [0, 1]);
}
// 3. a retry of a chunk that did arrive is ignored
{
  const api = make(); const { s, written } = session(api);
  for (const n of [0, 1, 1, 0, 2]) api.pageChunk(chunk(n));
  await s.writeQueue;
  assert.deepEqual(written, ['c0', 'c1', 'c2']);
  assert.equal(s.duplicates, 2);
}
// 4. a chunk that never comes: held for GAP_WAIT_MS, then counted and reported to the sender
{
  const api = make(); const { s, written } = session(api);
  api.pageChunk(chunk(0));
  assert.equal(api.pageChunk(chunk(2)).missing, 0); // still waiting for 1
  now = 7000;
  const res = api.pageChunk(chunk(3));
  await s.writeQueue;
  assert.equal(res.missing, 1);
  assert.deepEqual(written, ['c0', 'c2', 'c3']);
  assert.deepEqual(api.chunkStats(s).gaps, [{ from: 1, to: 1 }]);
  now = 0;
}
// 5. more than MAX_HELD chunks waiting: do not wait for the timeout
{
  const api = make(); const { s, written } = session(api);
  for (const n of [0, 3, 4, 5, 6]) api.pageChunk(chunk(n));
  await s.writeQueue;
  assert.equal(s.missing, 2);
  assert.deepEqual(written, ['c0', 'c3', 'c4', 'c5', 'c6']);
}
// 6. force (end of recording) flushes what is held
{
  const api = make(); const { s, written } = session(api);
  api.pageChunk(chunk(0)); api.pageChunk(chunk(2));
  api.drainChunks(s, true);
  await s.writeQueue;
  assert.deepEqual(written, ['c0', 'c2']);
  assert.equal(s.missing, 1);
}
// 7. no session / write error are reported to the sender, not swallowed
{
  const api = make();
  assert.equal(api.pageChunk(chunk(0)).ok, false);
  const { s } = session(api);
  s.writeError = new Error('disk full');
  const res = api.pageChunk(chunk(0));
  assert.equal(res.ok, false);
  assert.match(res.error, /write error: disk full/);
}
console.log('PASS chunk-order (7 cases)');
