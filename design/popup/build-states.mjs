// Builds states.html (visual spec of every popup state, light + dark)
// from popup.html, so the gallery and the template never drift apart.
// Usage: node design/popup/build-states.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, 'popup.html'), 'utf8');

const pick = (re) => { const m = src.match(re); if (!m) throw new Error('not found: ' + re); return m[0]; };
const header = pick(/<header class="mr-header">[\s\S]*?<\/header>/);
const footer = pick(/<footer class="mr-footer">[\s\S]*?<\/footer>/);
const tipsTpl = pick(/<div class="mr-tips"[\s\S]*?<\/div>/).replace(' id="tips" hidden>', ' id="tips">');
const tips = (...ids) => ids.reduce((h, id) => h.replace(`id="${id}" hidden>`, `id="${id}">`), tipsTpl);
const section = (name) =>
  pick(new RegExp(`<section class="mr-state" data-state="${name}"[\\s\\S]*?<\\/section>`))
    .replace(' hidden>', '>');

// Recovery card with n items (built from the <template>, as popup.js does).
const recoveryTpl = pick(/<section class="mr-recovery"[\s\S]*?<\/section>/);
const itemTpl = recoveryTpl.match(/<template id="recovery-item">([\s\S]*?)<\/template>/)[1];
const recovery = (items, confirming = false) => {
  const lis = items.map(([name, meta], i) => {
    let li = itemTpl.replace(/(mr-recovery__name"[^>]*>)[^<]*/, `$1${name}`).replace(/(mr-recovery__meta">)[^<]*/, `$1${meta}`);
    if (confirming && i === 0) li = li.replace('mr-recovery__delete" type="button">Delete', 'mr-recovery__delete is-confirming" type="button">Delete for good?');
    return li;
  }).join('');
  return recoveryTpl.replace(' hidden>', '>').replace(/<template[\s\S]*?<\/template>/, '')
    .replace(items.length > 1 ? 'A recording was not saved' : '\u0000', `${items.length} recordings were not saved`)
    .replace('<ul class="mr-recovery__list" id="recovery-list"></ul>', `<ul class="mr-recovery__list" id="recovery-list">${lis}</ul>`);
};
const errorVariant = (title, text, primary, secondary, detail) => {
  let h = section('error')
    .replace(/(id="error-title">)[^<]*/, `$1${title}`)
    .replace(/(id="error-text">)[^<]*/, `$1${text}`)
    .replace(/(id="btn-error-primary" type="button">)[^<]*/, `$1${primary}`);
  h = secondary
    ? h.replace(/(id="btn-error-secondary" type="button">)[^<]*/, `$1${secondary}`)
    : h.replace(/<button class="mr-btn mr-btn--secondary" id="btn-error-secondary"[^>]*>[^<]*<\/button>/, '');
  if (detail) h = h.replace('<p class="mr-error-detail" id="error-detail" hidden></p>', `<p class="mr-error-detail" id="error-detail">${detail}</p>`);
  return h;
};

// Variants that popup.js produces by changing text only.
const variants = [
  { id: 'not-meet', label: '1 · Not on a Meet tab', html: section('not-meet') },
  { id: 'ready', label: '2 · Ready (chat notice on)', html: section('ready') },
  {
    id: 'ready-nonotice', label: '2c · Ready, chat notice off (long reminder comes back)',
    html: section('ready').replace('id="notice-toggle" aria-describedby="notice-hint" checked>', 'id="notice-toggle" aria-describedby="notice-hint">'),
  },
  { id: 'ready-pin', label: '2d · Ready + pin hint (icon not pinned)', html: section('ready'), post: tips('pin-hint') },
  { id: 'ready-tips-max', label: '2e · Ready, notice off + pin hint (highest idle view)', html: section('ready').replace('id="notice-toggle" aria-describedby="notice-hint" checked>', 'id="notice-toggle" aria-describedby="notice-hint">'), post: tips('pin-hint') },
  { id: 'starting', label: '3 · Starting', html: section('starting') },
  { id: 'recording', label: '4 · Recording, notice posted', html: section('recording').replace('data-notice="posted" hidden', 'data-notice="posted"') },
  { id: 'recording-pending', label: '4a · Recording, notice being posted', html: section('recording').replace('data-notice="pending" hidden', 'data-notice="pending"') },
  { id: 'recording-failed', label: '4c · Recording, notice NOT posted (warning, recording continues)', html: section('recording').replace('data-notice="failed" role="alert" hidden', 'data-notice="failed" role="alert"') },
  {
    id: 'recording-nomic', label: '4b · Recording, microphone off, chat notice off',
    html: section('recording')
      .replace('<span id="mic-chip-text">Mic on</span>', '<span id="mic-chip-text">Mic off</span>')
      .replace('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
               '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>'),
  },
  {
    id: 'recording-micfail', label: '4d · Recording, microphone failed (warning, recording continues)',
    html: section('recording').replace('data-notice="posted" hidden', 'data-notice="posted"')
      .replace('id="mic-warning" role="alert" hidden', 'id="mic-warning" role="alert"')
      .replace(/(id="mic-warning-detail">)[^<]*/, '$1NotReadableError: Could not start audio source')
      .replace('<span id="mic-chip-text">Mic on</span>', '<span id="mic-chip-text">Mic off</span>')
      .replace('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>'),
  },
  {
    id: 'recording-two-warnings', label: '4e · Recording, microphone refused AND notice not posted (hint text hides)',
    html: section('recording').replace('data-notice="failed" role="alert" hidden', 'data-notice="failed" role="alert"')
      .replace('id="mic-warning" role="alert" hidden', 'id="mic-warning" role="alert"')
      .replace(/(id="mic-warning-title">)[^<]*/, '$1Chrome did not give the microphone to Meet Recorder.')
      .replace(/(id="mic-warning-detail">)[^<]*/, '$1NotAllowedError: Permission denied (state: granted)')
      .replace('<span id="mic-chip-text">Mic on</span>', '<span id="mic-chip-text">Mic off</span>')
      .replace('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>'),
  },
  {
    id: 'recording-slow', label: '4f · Recording, picture updates slowly (info, recording continues)',
    html: section('recording').replace('data-notice="posted" hidden', 'data-notice="posted"')
      .replace('id="video-warning" role="status" hidden', 'id="video-warning" role="status"'),
  },
  {
    id: 'recording-three-warnings', label: '4g · Recording, all three: notice not posted, microphone refused, picture slow',
    html: section('recording').replace('data-notice="failed" role="alert" hidden', 'data-notice="failed" role="alert"')
      .replace('id="mic-warning" role="alert" hidden', 'id="mic-warning" role="alert"')
      .replace(/(id="mic-warning-title">)[^<]*/, '$1Chrome did not give the microphone to Meet Recorder.')
      .replace(/(id="mic-warning-detail">)[^<]*/, '$1NotAllowedError: Permission denied (state: granted)')
      .replace('<span id="mic-chip-text">Mic on</span>', '<span id="mic-chip-text">Mic off</span>')
      .replace('id="video-warning" role="status" hidden', 'id="video-warning" role="status"'),
  },
  { id: 'settings', label: '9 · Settings view (from the gear or “Change”)', html: section('settings') },
  {
    id: 'settings-two', label: '9b · Settings view, High selected',
    html: section('settings')
      .replace('value="standard" checked>', 'value="standard">').replace('value="high">', 'value="high" checked>'),
  },
  {
    id: 'settings-folders', label: '9c · Settings view, Folders open',
    html: section('settings')
      .replace('<details class="mr-disclosure" id="settings-folders">', '<details class="mr-disclosure" id="settings-folders" open>'),
  },
  {
    id: 'settings-transcripts-off', label: '9d · Settings view, Transcripts open (off)',
    html: section('settings')
      .replace('<details class="mr-disclosure" id="settings-transcripts">', '<details class="mr-disclosure" id="settings-transcripts" open>'),
  },
  {
    id: 'settings-transcripts-on', label: '9e · Settings view, Transcripts open (on)',
    headerPatch: (h) => h
      .replace('title="Nothing leaves your computer"', 'title="Audio is sent to AssemblyAI for transcripts"')
      .replace('<span id="privacy-pill-text">100% local</span>', '<span id="privacy-pill-text">Local + AssemblyAI</span>'),
    html: section('settings')
      .replace('<details class="mr-disclosure" id="settings-transcripts">', '<details class="mr-disclosure" id="settings-transcripts" open>')
      .replace('id="transcribe-toggle" aria-describedby="transcribe-hint">', 'id="transcribe-toggle" aria-describedby="transcribe-hint" checked>')
      .replace('id="transcribe-fields" hidden>', 'id="transcribe-fields">')
      .replace('id="transcript-status" role="status"></p>', 'id="transcript-status" role="status" class="mr-status-line mr-status-line--ok">Key accepted · Saved 2026-12-12-1405-meet-abc-defg-hij.md</p>')
      .replace('class="mr-status-line" id="transcript-status" role="status" class="mr-status-line mr-status-line--ok"', 'class="mr-status-line mr-status-line--ok" id="transcript-status" role="status"'),
  },
  { id: 'saving', label: '5 · Saving, percentage not known yet (moving bar)', html: section('saving') },
  {
    id: 'saving-pct', label: '5b · Saving, 45 %',
    html: section('saving').replace('id="saving-pct" aria-hidden="true"></span>', 'id="saving-pct" aria-hidden="true">45 %</span>')
      .replace('max="100" aria-labelledby', 'max="100" value="45" aria-labelledby'),
  },
  { id: 'saved', label: '6 · Saved', html: section('saved') },
  { id: 'saved-tips', label: '6b · Saved + pin hint', html: section('saved'), post: tips('pin-hint') },
  { id: 'error-mic', label: '7a · Error: microphone blocked', html: section('error') },
  {
    id: 'error-tab-closed', label: '7b · Error: Meet tab closed during recording',
    html: section('error')
      .replace(/(id="error-title">)[^<]*/, '$1Recording stopped')
      .replace(/(id="error-text">)[^<]*/, '$1The Meet tab was closed. The part recorded so far is saved in your Downloads folder.')
      .replace(/(id="btn-error-primary" type="button">)[^<]*/, '$1Show in folder')
      .replace(/<button class="mr-btn mr-btn--secondary" id="btn-error-secondary"[^>]*>[^<]*<\/button>/, ''),
  },
  {
    id: 'error-capture', label: '7c · Error: cannot capture the tab (with technical detail)',
    html: errorVariant('Cannot record this tab', 'Another extension or app possibly records this tab now. Stop it, reload the Meet tab, then try again.', 'Try again', null, 'Cannot capture a tab with an active stream.'),
  },
  {
    id: 'error-mic-first', label: '7d · Microphone not allowed yet (first use)',
    html: errorVariant('Allow your microphone first', 'To record your voice, allow the microphone one time. Or record only the call audio.', 'Allow microphone', 'Record without my microphone'),
  },
  {
    id: 'error-crash', label: '7e · Recording stopped unexpectedly + recovery card',
    pre: recovery([['abc-defg-hij · 10 Nov, 14:03', '23 min · 140 MB · kept on this computer']]),
    html: errorVariant('The recording stopped unexpectedly', 'The part that was recorded is safe. Save it with the button above.', 'OK', null),
  },
  {
    id: 'error-generic', label: '7f · Error: something went wrong (generic)',
    html: errorVariant('Something went wrong', 'Meet Recorder could not finish this action. Try again. If it happens again, report it on GitHub with the detail below.', 'OK', null, 'Error: Offscreen document is not available.'),
  },
  {
    id: 'recovery-ready', label: '8 · Ready + recovery card (target card hides to save space)',
    pre: recovery([['abc-defg-hij · 10 Nov, 14:03', '23 min · 140 MB · kept on this computer']]),
    html: section('ready'),
  },
  {
    id: 'recovery-two', label: '8b · Not on a Meet tab + 2 unsaved recordings, “Delete” waits for a 2nd click',
    pre: recovery([['abc-defg-hij · 10 Nov, 14:03', '23 min · 140 MB · kept on this computer'], ['xyz-abcd-efg · 9 Nov, 09:30', '51 min · 305 MB · kept on this computer']], true),
    html: section('not-meet'),
  },
];
// Ids must be unique in one document: suffix them per instance.
const uniq = (html, suffix) => html
  .replace(/\bid="([^"]+)"/g, `id="$1-${suffix}"`)
  .replace(/\b(for|aria-labelledby|aria-describedby)="([^"]+)"/g, `$1="$2-${suffix}"`)
  .replace(/\bname="([^"]+)"/g, `name="$1-${suffix}"`);

const popup = (v, theme) => {
  let hdr = /^(starting|recording|saving)/.test(v.id) ? header.replace('id="btn-open-settings"', 'id="btn-open-settings" hidden') : header;
  if (v.headerPatch) hdr = v.headerPatch(hdr);
  return uniq(`
<div class="mr-popup mr-frame" data-theme="${theme}">
  ${hdr}
  <main>${v.pre || ''}${v.html}${v.post || ''}</main>
  ${footer}
</div>`, `${v.id}-${theme}`);
};

const rows = variants.map((v) => `
<section class="pv-row" id="${v.id}" aria-labelledby="pv-${v.id}">
  <h2 class="pv-label" id="pv-${v.id}">${v.label}</h2>
  <div class="pv-pair">
    <figure><figcaption>Light</figcaption>${popup(v, 'light')}</figure>
    <figure><figcaption>Dark</figcaption>${popup(v, 'dark')}</figure>
  </div>
</section>`).join('\n');

const out = `<!doctype html>
<!-- GENERATED by build-states.mjs from popup.html — do not edit by hand. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Popup States</title>
<link rel="stylesheet" href="popup.css">
<link rel="stylesheet" href="preview.css">
</head>
<body class="pv">
<header class="pv-head">
  <h1>Meet Recorder — popup states</h1>
  <p>Visual spec. Width 340&nbsp;px. Each state shows the light and the dark theme. Copy markup from <code>popup.html</code>, styles from <code>popup.css</code>.</p>
  <nav aria-label="States"><ul>${variants.map((v) => `<li><a href="#${v.id}">${v.label}</a></li>`).join('')}</ul></nav>
</header>
${rows}
</body>
</html>
`;
writeFileSync(join(here, 'states.html'), out);
console.log('states.html written:', variants.length, 'states');
