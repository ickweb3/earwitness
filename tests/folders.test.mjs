import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DOWNLOAD_SUBFOLDER,
  buildDownloadName,
  buildTranscriptDownloadName,
  sanitizeFolder,
} from '../extension/src/constants.js';

test('sanitizeFolder strips traversal, drive prefixes, leading/trailing slashes and empty segments', () => {
  assert.equal(sanitizeFolder('../x'), 'x');
  assert.equal(sanitizeFolder('../../a/../b'), 'a/b');
  assert.equal(sanitizeFolder('C:\\a\\b'), 'a/b');
  assert.equal(sanitizeFolder('d:Calls\\2026'), 'Calls/2026');
  assert.equal(sanitizeFolder('/abs/'), 'abs');
  assert.equal(sanitizeFolder('///a//b///c//'), 'a/b/c');
  assert.equal(sanitizeFolder('Calls/./2026'), 'Calls/2026');
});

test('sanitizeFolder removes illegal filename characters and trims segment ends', () => {
  assert.equal(sanitizeFolder('a/<b>:c"d|e?f*g\x00\x1f\x7f/h'), 'a/bcdefg/h');
  assert.equal(sanitizeFolder('  .Calls. / .. /  2026...  '), 'Calls/2026');
  assert.equal(sanitizeFolder('Calls/2026'), 'Calls/2026');
});

test('sanitizeFolder caps total length at 120 without dangling separators or dots', () => {
  const long = 'a'.repeat(150);
  assert.equal(sanitizeFolder(long).length, 120);
  const slashAtBoundary = `${'a'.repeat(119)}/bbb`;
  assert.equal(sanitizeFolder(slashAtBoundary), 'a'.repeat(119));
  const dotAtBoundary = `${'a'.repeat(117)}/b.cd`;
  assert.equal(sanitizeFolder(dotAtBoundary), `${'a'.repeat(117)}/b`);
});

test('sanitizeFolder falls back to default when result is empty', () => {
  assert.equal(sanitizeFolder(''), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder('   '), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder('../..'), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder('<>:"|?*'), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder('C:\\'), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder(undefined), DOWNLOAD_SUBFOLDER);
  assert.equal(sanitizeFolder('', ''), '');
  assert.equal(sanitizeFolder('../..', ''), '');
});

test('buildDownloadName uses custom folder and sanitizes it', () => {
  const d = new Date(2026, 10, 10, 9, 5);
  assert.equal(
    buildDownloadName('abc-defg-hij', d, 'audio', 'Weekly-Sync', 'Calls/2026'),
    'Calls/2026/2026-11-10-0905-Weekly-Sync-meet-abc-defg-hij-audio.webm',
  );
  assert.equal(
    buildDownloadName('abc-defg-hij', d, 'video', null, 'C:\\Videos\\Meet'),
    'Videos/Meet/2026-11-10-0905-meet-abc-defg-hij.webm',
  );
  assert.equal(
    buildDownloadName('abc-defg-hij', d, 'audio', null, ''),
    'MeetRec/2026-11-10-0905-meet-abc-defg-hij-audio.webm',
  );
});

test('buildTranscriptDownloadName uses transcriptsFolder or falls back to recording folder', () => {
  assert.equal(
    buildTranscriptDownloadName('Calls/2026/2026-11-10-0905-Standup-meet-abc-defg-hij-audio.webm', ''),
    'Calls/2026/2026-11-10-0905-Standup-meet-abc-defg-hij.md',
  );
  assert.equal(
    buildTranscriptDownloadName('Calls/2026/2026-11-10-0905-Standup-meet-abc-defg-hij-audio.webm', 'Notes/Transcripts'),
    'Notes/Transcripts/2026-11-10-0905-Standup-meet-abc-defg-hij.md',
  );
  assert.equal(
    buildTranscriptDownloadName('MeetRec/2026-11-10-0905-meet-abc-defg-hij-audio.webm', '../Transcripts//2026/'),
    'Transcripts/2026/2026-11-10-0905-meet-abc-defg-hij.md',
  );
});
