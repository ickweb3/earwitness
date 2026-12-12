<p align="center">
  <img src="docs/hero.png" alt="Meet Recorder: your Meet calls, recorded by themselves" width="880">
</p>

<p align="center"><strong>Records your Google Meet™ calls to a local audio file, on its own.</strong><br>
No bot in the call, no click, no account. Nothing leaves your computer unless you turn on transcripts. Free and open source.</p>

<p align="center">
  <img src="docs/demo-record.gif" alt="Demo: join a Meet call, the recording starts by itself, leave the call, the files are in Downloads/MeetRec" width="880">
</p>

Meet Recorder is a Chrome extension. You join a call, it starts recording; you leave, it saves a `.webm` file and a `.json` with who spoke when into `Downloads/MeetRec/` (or another subfolder of Downloads that you choose). Everything stays on your computer by default; optional AssemblyAI transcription is off unless you turn it on with your own API key.

## Why this one

Open-source Meet recorders are built on `chrome.tabCapture`, and Chrome gives a tab stream only after you click the extension on that tab. So they all need a click per call, and a forgotten click is a lost call. Meet Recorder records inside the Meet page instead (a script in the page's own context that taps the audio Meet plays and the audio Meet sends), so it needs no click.

| | Meet Recorder | Typical tabCapture recorder |
|---|---|---|
| Starts by itself when you join | yes | no, one click per call |
| You and the others on separate channels | yes, stereo: left = you, right = everyone else | usually one mixed track |
| Your voice | the track Meet actually sends: muted in Meet = silent in the file, no microphone permission | opens the microphone itself: extra permission, echo, records while you are muted |
| Notices a broken recording during the call | yes, watchdog: banner, notification, new file | no, you find out afterwards |
| Written to disk while recording | yes, every 2 s; a browser crash keeps the call | varies, often kept in memory |
| Who spoke when | yes, `.json` next to the audio | rarely |
| Health report per file | channel levels, lost chunks, restarts | no |
| Network requests | none by default (optional AssemblyAI upload with your own key) | varies |

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin Meet Recorder in the toolbar (puzzle icon → pin).

Chrome 116 or later. Reload an open Meet tab after installing or updating.

## How it works

- **Automatic audio.** With **Record calls automatically** on (Settings in the popup, on by default), the recording starts when the hang-up button appears and stops when it is gone. Audio only, stereo Opus in WebM, about 40 MB per hour.
- **Manual video.** The **Start recording** button in the popup records the picture and sound of the Meet tab, with an optional chat notice for the participants.
- **Files and folders.** By default files go to `Downloads/MeetRec/YYYY-MM-DD-HHmm-[<Title>-]meet-<code>-audio.webm` and `<same name>.json`. In Settings → **Folders**, you can set **Recordings folder** (default `MeetRec`) and **Transcripts folder** (default: same as recordings). Both are paths inside your Downloads folder; subfolders like `Calls/2026` are allowed.
- **Speaker names.** With **Save speaker names** on, the extension turns on Meet captions on your screen during the recording and logs who spoke when (names and times, not the caption text). It turns the captions back off at the end if it turned them on.
- **Toolbar icon.** Grey bars on other tabs, the green mark on a Meet call tab, a red stop mark while it records, a red `!` when something is wrong.

### The `.json` next to each recording

`title`, `meetingCode`, `durationMs`, `file`, `startedAt`, `startedAtIso`, `endReason`, `extensionVersion`, `participants` (`name`, `first_s`, `last_s`), `turns` (who spoke, from when to when) and `health`:

- `levels.me` / `levels.others`: `peakDb`, `rmsDb`, `silentPct`, `longestSilentS`
- `chunks`: `received`, `written`, `missing`, `duplicates`, `outOfOrder`, `writeErrors`, `gaps`
- `restarts`, `startAttempts`, `watchdog` (events with `kind`, `at_s`, `detail`), `sources`, `remote`

### Watchdog

| Problem | What happens |
|---|---|
| The start failed (for example another tab is recording) | retried while the call lasts, backoff 2 … 60 s |
| The recorder did not answer within 10 s | the empty session is dropped, the start is retried |
| No audio chunk for 15 s | the file is closed and saved, a new file starts |
| A chunk was lost or the writer is gone | the file is closed, a new file starts |
| The recorder died | the file is closed, a new file starts |
| The others' channel is silent for 3 min while they are audibly talking | audio sources are collected again; still silent after 60 s → a new file |
| The extension was reloaded under an open call | banner: reload the Meet tab |

Every problem shows a red banner at the top of the Meet tab, a Chrome notification and a red `!` on the toolbar icon, and is written into `health.watchdog`. The microphone channel is never judged: being muted is normal.

## Transcripts

<p align="center">
  <img src="docs/demo-transcript.gif" alt="Demo: turn on transcripts in Settings, get a Markdown transcript with speaker names" width="880">
</p>

Optional transcription via AssemblyAI is **off by default**. To turn it on, open Settings → **Transcripts**, enable **Transcribe recordings** (which asks Chrome for optional access to `https://api.assemblyai.com/*`), and enter your own AssemblyAI API key.

- After each automatic audio recording finishes, the audio is uploaded to AssemblyAI with multichannel speaker diarization. Manual video recordings are not transcribed.
- Speaker names are resolved locally from the stereo channel split (left channel = **Your name in transcripts**, default `Me`), the participants seen on the Meet page, and the caption speaking timeline. The `.json` sidecar is never uploaded.
- The finished transcript is saved as `<recording base name without -audio>.md` in your **Transcripts folder** (or the recording's folder if left blank), and a Chrome notification tells you when it is saved or if it fails.
- Leave **Language** blank for automatic language detection, or enter a language code (such as `en` or `uk`).

## Before you record

Tell all participants that you record. In many countries the law requires their consent, and automatic recording does not post anything in the call for you. On a managed work or school account, follow your organisation's recording policy. You can turn automatic recording off in Settings and record only by hand.

## Privacy

Meet Recorder makes **no network requests** unless you turn on **Transcribe recordings** in Settings: no server, no analytics, no account. When transcription is on, the audio of each automatic recording — and nothing else — goes to `api.assemblyai.com` under your own API key, and AssemblyAI's terms apply. Full text: [PRIVACY.md](PRIVACY.md).

## Permissions

| Permission | Why |
|---|---|
| `https://meet.google.com/*` | Runs the recorder and the call detection in Meet pages. No other site. |
| `https://api.assemblyai.com/*` *(optional)* | Requested only when you turn on **Transcribe recordings**; sends automatic recording audio to AssemblyAI under your own key and fetches the transcript. |
| `offscreen` | A hidden extension page writes the recording to disk (and uploads audio when transcription is on), so it continues when the popup is closed. |
| `downloads` | Saves the finished recordings, `.json` files and optional `.md` transcripts to your Downloads folder. |
| `storage`, `unlimitedStorage` | Settings, recording state, recent transcript job status, and the temporary copy of a recording in the browser's private file system (long calls are large). |
| `alarms` | Polls AssemblyAI periodically until an in-progress transcript finishes. |
| `notifications` | Tells you when a recording has a problem, or when an optional transcript is saved or fails. |
| `tabCapture`, `activeTab`, `scripting` | Only for the manual video recording: capture the tab after your click, read the window size, post your chat notice. |

Chrome shows the install warning "Read and change all your data on all websites". `tabCapture` causes it for every extension that can capture a tab. Meet Recorder runs only on `meet.google.com`.

## Limits

- Google Meet only, desktop Chrome (other Chromium browsers probably work, not tested).
- Automatic mode records audio only. Video needs the Start button.
- The recorder depends on how the Meet page is built, which is not a public API. If Google changes it, automatic start or speaker names can stop working until an update; the manual recording does not depend on it. Call detection is checked with the English, Ukrainian and Russian Meet interface and falls back to the hang-up icon in other languages.
- People who never appear on screen in a large call can be missing from `participants`.
- WebM (Opus). Convert with `ffmpeg -i call.webm call.mp3` if you need another format.

## Development

No build step and no runtime dependencies: `extension/` is what Chrome loads.

```sh
npm test                 # unit tests, no browser
npm i && npx playwright install chromium
npm run test:e2e         # fake Meet page: happy paths and three failure modes
npm run package          # dist/meet-recorder-<version>.zip
```

The end-to-end test serves a fake Meet page (440 Hz "me", 880 Hz "others") and checks automatic start and stop, the channel split, and that the watchdog catches dropped chunks, an unanswered start and a silent channel. Design sources and generators are in `design/`.

`extras/name-calls/` is an optional Python script that renames recordings after the matching Google Calendar event.

## Credits and licence

Meet Recorder is a fork of [OwnTape](https://github.com/AlexJoom/OwnTape) (MIT), which gave it the crash-safe file writer, the manual tab recording and the popup. The sender-track hook in `extension/src/page-hook.js` is adapted from [mova-flow-meet-recorder](https://github.com/f3an/mova-flow-meet-recorder) (Apache-2.0). See [LICENSE](LICENSE), [LICENSE-APACHE-mova-flow](LICENSE-APACHE-mova-flow) and [NOTICE](NOTICE).

Google Meet is a trademark of Google LLC. Meet Recorder is not affiliated with or endorsed by Google.
