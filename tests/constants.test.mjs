import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDownloadName, meetingCodeFromUrl, migrateNoticeText, NOTICE_DEFAULT_TEXT } from '../extension/src/constants.js';

test('a chat notice saved under the former product name is migrated', () => {
  const former = ['Meet', 'Recorder'].join(' ');
  assert.equal(migrateNoticeText(`I am recording this call with ${former}. Tell me if you do not agree.`), NOTICE_DEFAULT_TEXT);
  assert.equal(migrateNoticeText(`Heads up: ${former} is on. ${former} saves audio only.`), 'Heads up: Earwitness is on. Earwitness saves audio only.');
  assert.equal(migrateNoticeText('I record this call.'), 'I record this call.');
  assert.equal(migrateNoticeText(undefined), undefined);
});

test('meeting code from Meet URLs', () => {
  assert.equal(meetingCodeFromUrl('https://meet.google.com/abc-defg-hij'), 'abc-defg-hij');
  assert.equal(meetingCodeFromUrl('https://meet.google.com/abc-defg-hij?authuser=1'), 'abc-defg-hij');
  assert.equal(meetingCodeFromUrl('https://meet.google.com/meet/abc-defg-hij'), 'abc-defg-hij');
  assert.equal(meetingCodeFromUrl('https://meet.google.com/'), null);
  assert.equal(meetingCodeFromUrl('https://meet.google.com/landing'), null);
  assert.equal(meetingCodeFromUrl('https://evil.example/abc-defg-hij'), null);
  assert.equal(meetingCodeFromUrl(undefined), null);
});

test('download name', () => {
  assert.equal(buildDownloadName('abc-defg-hij', new Date(2026, 10, 10, 9, 5)), 'MeetRec/2026-11-10-0905-meet-abc-defg-hij.webm');
  assert.equal(buildDownloadName(null, new Date(2026, 0, 2, 14, 30)), 'MeetRec/2026-01-02-1430-meet-tab.webm');
});
