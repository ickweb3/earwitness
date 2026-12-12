// AssemblyAI v2 HTTP client. Uses only fetch (no chrome.* APIs) so it runs in
// the offscreen document, the service worker, the popup and Node unit tests.

export const ASSEMBLYAI_BASE = 'https://api.assemblyai.com/v2';

/** Removes the API key from any text before it is put in an error or shown to the user. */
export function redactKey(text, apiKey) {
  let s = String(text ?? '');
  const key = String(apiKey ?? '').trim();
  if (key && s.includes(key)) s = s.split(key).join('[redacted]');
  return s;
}

function requireKey(apiKey) {
  const key = String(apiKey ?? '').trim();
  if (!key) throw new Error('AssemblyAI API key is empty');
  return key;
}

async function readErrorMessage(res, apiKey) {
  let detail = '';
  try {
    const body = await res.text();
    if (body) {
      try {
        const parsed = JSON.parse(body);
        detail = parsed?.error || parsed?.message || body;
      } catch {
        detail = body;
      }
    }
  } catch {
    // ignore body read failures
  }
  const clean = redactKey(detail, apiKey).trim();
  return clean ? `HTTP ${res.status}: ${clean}` : `HTTP ${res.status}`;
}

function makeHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Uploads raw audio bytes to AssemblyAI.
 * POST /v2/upload -> returns upload_url.
 */
export async function uploadAudio(bytes, apiKey, fetchFn = globalThis.fetch) {
  const key = requireKey(apiKey);
  let res;
  try {
    res = await fetchFn(`${ASSEMBLYAI_BASE}/upload`, {
      method: 'POST',
      headers: {
        authorization: key,
        'content-type': 'application/octet-stream',
      },
      body: bytes,
    });
  } catch (err) {
    throw new Error(redactKey(err?.message || err, key));
  }
  if (!res.ok) {
    throw makeHttpError(await readErrorMessage(res, key), res.status);
  }
  const data = await res.json();
  if (!data?.upload_url) throw new Error('AssemblyAI upload response missing upload_url');
  return data.upload_url;
}

/**
 * Creates a multichannel diarized transcript job.
 * POST /v2/transcript -> returns transcript id.
 *
 * Fallbacks on HTTP 400:
 * - message mentions "speech_model": retry once without speech_models
 * - message mentions "speaker_labels" or "multichannel": retry once with speaker_labels: false
 */
export async function createTranscript(audioUrl, apiKey, { language = '' } = {}, fetchFn = globalThis.fetch) {
  const key = requireKey(apiKey);
  const body = {
    audio_url: audioUrl,
    multichannel: true,
    speaker_labels: true,
    punctuate: true,
    format_text: true,
    speech_models: ['assemblyai-stt-3-7', 'universal-2'],
  };
  const lang = String(language || '').trim();
  if (lang) body.language_code = lang;
  else body.language_detection = true;

  let droppedSpeechModels = false;
  let disabledSpeakerLabels = false;

  for (;;) {
    let res;
    try {
      res = await fetchFn(`${ASSEMBLYAI_BASE}/transcript`, {
        method: 'POST',
        headers: {
          authorization: key,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new Error(redactKey(err?.message || err, key));
    }
    if (res.ok) {
      const data = await res.json();
      if (!data?.id) throw new Error('AssemblyAI transcript response missing id');
      return data.id;
    }
    const msg = await readErrorMessage(res, key);
    if (res.status === 400) {
      if (!droppedSpeechModels && /speech_model/i.test(msg)) {
        droppedSpeechModels = true;
        delete body.speech_models;
        continue;
      }
      if (!disabledSpeakerLabels && /speaker_labels|multichannel/i.test(msg)) {
        disabledSpeakerLabels = true;
        body.speaker_labels = false;
        continue;
      }
    }
    throw makeHttpError(msg, res.status);
  }
}

/**
 * Fetches transcript status and utterances.
 * GET /v2/transcript/{id}
 */
export async function getTranscript(id, apiKey, fetchFn = globalThis.fetch) {
  const key = requireKey(apiKey);
  let res;
  try {
    res = await fetchFn(`${ASSEMBLYAI_BASE}/transcript/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: {
        authorization: key,
      },
    });
  } catch (err) {
    throw new Error(redactKey(err?.message || err, key));
  }
  if (!res.ok) {
    throw makeHttpError(await readErrorMessage(res, key), res.status);
  }
  return res.json();
}

/**
 * Cheap key validation: GET /v2/transcript?limit=1
 * Returns { ok: true } or { ok: false, status, error }.
 */
export async function verifyKey(apiKey, fetchFn = globalThis.fetch) {
  const key = requireKey(apiKey);
  try {
    const res = await fetchFn(`${ASSEMBLYAI_BASE}/transcript?limit=1`, {
      method: 'GET',
      headers: {
        authorization: key,
      },
    });
    if (res.ok) return { ok: true };
    return { ok: false, status: res.status, error: await readErrorMessage(res, key) };
  } catch (err) {
    return { ok: false, status: 0, error: redactKey(err?.message || err, key) };
  }
}
