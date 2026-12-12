import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSEMBLYAI_BASE,
  createTranscript,
  getTranscript,
  uploadAudio,
  verifyKey,
} from '../extension/src/assemblyai.js';

function mockResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

test('uploadAudio sends POST /v2/upload with authorization and octet-stream body', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return mockResponse(200, { upload_url: 'https://cdn.assemblyai.com/upload/abc' });
  };
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const url = await uploadAudio(bytes, 'test-key-123', fakeFetch);
  assert.equal(url, 'https://cdn.assemblyai.com/upload/abc');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${ASSEMBLYAI_BASE}/upload`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'test-key-123');
  assert.equal(calls[0].init.headers['content-type'], 'application/octet-stream');
  assert.equal(calls[0].init.body, bytes);
});

test('createTranscript sends exact payload for auto-detect and explicit language', async () => {
  const bodies = [];
  const headers = [];
  const fakeFetch = async (url, init) => {
    assert.equal(url, `${ASSEMBLYAI_BASE}/transcript`);
    assert.equal(init.method, 'POST');
    headers.push(init.headers);
    bodies.push(JSON.parse(init.body));
    return mockResponse(200, { id: 'tr-1' });
  };

  const idAuto = await createTranscript('https://cdn.assemblyai.com/u/1', 'key-auto', {}, fakeFetch);
  assert.equal(idAuto, 'tr-1');
  assert.equal(headers[0].authorization, 'key-auto');
  assert.equal(headers[0]['content-type'], 'application/json');
  assert.deepEqual(bodies[0], {
    audio_url: 'https://cdn.assemblyai.com/u/1',
    multichannel: true,
    speaker_labels: true,
    punctuate: true,
    format_text: true,
    speech_models: ['assemblyai-stt-3-7', 'universal-2'],
    language_detection: true,
  });

  const idLang = await createTranscript('https://cdn.assemblyai.com/u/2', 'key-lang', { language: 'uk' }, fakeFetch);
  assert.equal(idLang, 'tr-1');
  assert.deepEqual(bodies[1], {
    audio_url: 'https://cdn.assemblyai.com/u/2',
    multichannel: true,
    speaker_labels: true,
    punctuate: true,
    format_text: true,
    speech_models: ['assemblyai-stt-3-7', 'universal-2'],
    language_code: 'uk',
  });
});

test('createTranscript retries once without speech_models on 400 mentioning speech_model', async () => {
  const bodies = [];
  const fakeFetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) {
      return mockResponse(400, { error: 'Invalid parameter: speech_models not supported' });
    }
    return mockResponse(200, { id: 'tr-fallback-model' });
  };

  const id = await createTranscript('https://cdn.assemblyai.com/u/1', 'key-1', {}, fakeFetch);
  assert.equal(id, 'tr-fallback-model');
  assert.equal(bodies.length, 2);
  assert.ok('speech_models' in bodies[0]);
  assert.ok(!('speech_models' in bodies[1]));
  assert.equal(bodies[1].speaker_labels, true);
});

test('createTranscript retries once with speaker_labels: false on 400 mentioning speaker_labels or multichannel', async () => {
  for (const errText of ['speaker_labels cannot be combined', 'multichannel conflict']) {
    const bodies = [];
    const fakeFetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) {
        return mockResponse(400, { error: errText });
      }
      return mockResponse(200, { id: 'tr-fallback-sl' });
    };

    const id = await createTranscript('https://cdn.assemblyai.com/u/1', 'key-1', {}, fakeFetch);
    assert.equal(id, 'tr-fallback-sl');
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].speaker_labels, true);
    assert.equal(bodies[1].speaker_labels, false);
    assert.equal(bodies[1].multichannel, true);
  }
});

test('getTranscript fetches /v2/transcript/{id} with authorization header', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return mockResponse(200, { id: 'tr-99', status: 'completed', utterances: [], language_code: 'en', audio_duration: 42 });
  };
  const data = await getTranscript('tr-99', 'key-get', fakeFetch);
  assert.equal(data.status, 'completed');
  assert.equal(calls[0].url, `${ASSEMBLYAI_BASE}/transcript/tr-99`);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers.authorization, 'key-get');
});

test('verifyKey calls GET /v2/transcript?limit=1 and reports accepted/refused', async () => {
  const okRes = await verifyKey('good-key', async (url, init) => {
    assert.equal(url, `${ASSEMBLYAI_BASE}/transcript?limit=1`);
    assert.equal(init.headers.authorization, 'good-key');
    return mockResponse(200, { transcripts: [] });
  });
  assert.equal(okRes.ok, true);

  const badRes = await verifyKey('bad-key-secret', async () => mockResponse(401, { error: 'Unauthorized for bad-key-secret' }));
  assert.equal(badRes.ok, false);
  assert.equal(badRes.status, 401);
  assert.ok(!badRes.error.includes('bad-key-secret'));
});

test('API key never appears in thrown errors across all endpoints', async () => {
  const secret = 'aai-super-secret-token-987654';
  const echoingHttp = async () => mockResponse(500, { error: `Upstream failed with token ${secret}` });
  const echoingNet = async () => {
    throw new Error(`Socket reset using ${secret}`);
  };

  for (const fn of [
    () => uploadAudio(new Uint8Array([1]), secret, echoingHttp),
    () => uploadAudio(new Uint8Array([1]), secret, echoingNet),
    () => createTranscript('https://example.com/a', secret, {}, echoingHttp),
    () => createTranscript('https://example.com/a', secret, {}, echoingNet),
    () => getTranscript('id-1', secret, echoingHttp),
    () => getTranscript('id-1', secret, echoingNet),
  ]) {
    await assert.rejects(fn, (err) => {
      assert.ok(err instanceof Error);
      assert.ok(!err.message.includes(secret), `key leaked in error: ${err.message}`);
      return true;
    });
  }
});

test('empty API key throws without calling fetch', async () => {
  let called = false;
  const fakeFetch = async () => {
    called = true;
    return mockResponse(200, {});
  };
  await assert.rejects(() => uploadAudio(new Uint8Array([1]), '', fakeFetch), /empty/i);
  await assert.rejects(() => createTranscript('https://example.com/a', '   ', {}, fakeFetch), /empty/i);
  await assert.rejects(() => getTranscript('id-1', '', fakeFetch), /empty/i);
  assert.equal(called, false);
});
