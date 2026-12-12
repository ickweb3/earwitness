<p align="center">
  <img src="docs/hero.png" alt="Meet Recorder: your Meet calls, recorded by themselves" width="880">
</p>

<p align="center"><strong>Records your Google Meet™ calls to a local audio file, on its own.</strong><br>
No bot in the call, no click, no account. Nothing leaves your computer unless you turn on transcripts. Free and open source.</p>

<p align="center">
  <img src="docs/demo-record.gif" alt="Demo: join a Meet call, the recording starts by itself, leave the call, the files are in Downloads/MeetRec" width="880">
</p>


Meet Recorder is a Chrome extension. You join a call and it starts recording; you leave and a `.webm` audio file is in `Downloads/MeetRec/`, with a `.json` that says who spoke when. It is free, it needs no account, and nothing leaves your computer unless you turn on transcripts.

## How it compares

### With paid notetakers

| | Price | Bot joins the call | Audio file on your disk | Limits |
|---|---|---|---|---|
| **Meet Recorder** | free, open source | no | yes, stereo `.webm` | none |
| [Fireflies](https://fireflies.ai/pricing) | free plan; Pro $10 a seat per month billed yearly ($18 monthly) | yes, by default | no, kept in their cloud | free: 400 minutes of storage per team; 2 hours per meeting |
| [Otter](https://otter.ai/pricing) | free plan; Pro $8.33 a user per month billed yearly ($16.99 monthly) | yes | no, kept in their cloud | free: 300 minutes a month, 30 minutes per conversation; Pro: 1,200 minutes, 90 per meeting |
| [tl;dv](https://tldv.io/app/pricing/) | free plan; Pro $18 a seat per month billed yearly ($29 monthly) | yes, by default | no, kept in their cloud | free: AI notes on the first 10 meetings, recordings kept 3 months; 3 hours per recording |
| [Fathom](https://www.fathom.ai/pricing) | free plan; Premium $16 a month billed yearly ($20 monthly) | yes, by default (bot-free mode in beta) | no, kept in their cloud (you can download it) | free: advanced summaries on 5 calls a month |
| [Tactiq](https://tactiq.io/buy) | free plan; Pro $8 a user per month | no | no audio at all, text only | free: 5 AI credits a month |
| [Granola](https://www.granola.ai/pricing) | free plan; Business $14 a user per month | no | no audio at all, text only | free: 30 days of history |

Prices and limits are from the vendors' pricing and help pages, December 2026. These services also write summaries, search across meetings and push notes into a CRM; Meet Recorder does none of that. It gives you the recording and, if you want, a transcript. A transcript costs what AssemblyAI charges your own key, about $0.46 per hour of call at their list price (a stereo file is billed as two channels).

The numbers from my first 16 recorded calls (disk use, transcript cost) and the pipeline I run around the recorder are in the write-up: [Free Fireflies alternative: an open-source Google Meet recorder](https://www.ickweb3.com/blog/google-meet-recorder).

### With open-source recorders

Open-source Meet recorders are built on `chrome.tabCapture`, and Chrome gives a tab stream only after you click the extension on that tab, so a forgotten click is a lost call. Meet Recorder records inside the Meet page, so it needs no click. It also:

- puts you and everyone else on separate channels (left = you, right = the others);
- takes your voice from the track Meet actually sends, so muted in Meet is silent in the file, with no microphone permission;
- notices a broken recording during the call, closes the file and starts a new one;
- writes to disk every 2 seconds, so a browser crash keeps the call.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin Meet Recorder in the toolbar (puzzle icon → pin).

Chrome 116 or later. Reload an open Meet tab after installing or updating.

## How it works

- **Automatic audio.** On by default: the recording starts when you join and stops when you leave. Stereo Opus in WebM, about 40 MB per hour.
- **Manual video.** The **Start recording** button in the popup records the picture and sound of the Meet tab, with an optional chat notice for the participants.
- **Speaker names.** The extension turns on Meet captions on your screen and logs who spoke when (names and times, not the caption text).
- **Folders.** Recordings and transcripts go to subfolders of Downloads that you set in Settings (default `MeetRec`).
- **Toolbar icon.** Grey bars on other tabs, the green mark on a Meet call tab, a red stop mark while it records, a red `!` when something is wrong.

## Transcripts

<p align="center">
  <img src="docs/demo-transcript.gif" alt="Demo: turn on transcripts in Settings, get a Markdown transcript with speaker names" width="880">
</p>

Off by default. Turn on **Transcribe recordings** in Settings and enter your own [AssemblyAI](https://www.assemblyai.com) API key. After each automatic recording the audio is sent to AssemblyAI, and a Markdown transcript with speaker names is saved next to the recording. Names are worked out on your computer from the two channels, the participants on the page and the caption timeline. Set **Your name in transcripts** to your name as Meet shows it. Manual video recordings are not transcribed.

## Consent and privacy

Tell all participants that you record. In many countries the law requires their consent, and automatic recording posts nothing in the call for you. On a work or school account, follow your organisation's policy.

Meet Recorder makes no network requests unless you turn on transcripts: no server, no analytics, no account. With transcripts on, the audio of each automatic recording, and nothing else, goes to `api.assemblyai.com` under your own key. Full text: [PRIVACY.md](PRIVACY.md).

## Details

<details>
<summary>Limits</summary>

- Google Meet only, desktop Chrome (other Chromium browsers probably work, not tested).
- Automatic mode records audio only. Video needs the Start button.
- The recorder depends on how the Meet page is built, which is not a public API. If Google changes it, automatic start or speaker names can stop working until an update; the manual recording does not depend on it. Call detection is checked with the English, Ukrainian and Russian Meet interface and falls back to the hang-up icon in other languages.
- People who never appear on screen in a large call can be missing from `participants`.
- WebM (Opus). Convert with `ffmpeg -i call.webm call.mp3` if you need another format.

</details>

<details>
<summary>What happens when a recording breaks (watchdog)</summary>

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

</details>

<details>
<summary>The <code>.json</code> next to each recording</summary>

`title`, `meetingCode`, `durationMs`, `file`, `startedAt`, `startedAtIso`, `endReason`, `extensionVersion`, `participants` (`name`, `first_s`, `last_s`), `turns` (who spoke, from when to when) and `health`:

- `levels.me` / `levels.others`: `peakDb`, `rmsDb`, `silentPct`, `longestSilentS`
- `chunks`: `received`, `written`, `missing`, `duplicates`, `outOfOrder`, `writeErrors`, `gaps`
- `restarts`, `startAttempts`, `watchdog` (events with `kind`, `at_s`, `detail`), `sources`, `remote`

</details>

<details>
<summary>Permissions</summary>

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

</details>

<details>
<summary>Development</summary>

No build step and no runtime dependencies: `extension/` is what Chrome loads.

```sh
npm test                 # unit tests, no browser
npm i && npx playwright install chromium
npm run test:e2e         # fake Meet page: happy paths and three failure modes
npm run package          # dist/meet-recorder-<version>.zip
```

The end-to-end test serves a fake Meet page (440 Hz "me", 880 Hz "others") and checks automatic start and stop, the channel split, and that the watchdog catches dropped chunks, an unanswered start and a silent channel. Design sources and generators are in `design/`.

`extras/name-calls/` is an optional Python script that renames recordings after the matching Google Calendar event.

</details>

## Credits and licence

Meet Recorder is a fork of [OwnTape](https://github.com/AlexJoom/OwnTape) (MIT), which gave it the crash-safe file writer, the manual tab recording and the popup. The sender-track hook in `extension/src/page-hook.js` is adapted from [mova-flow-meet-recorder](https://github.com/f3an/mova-flow-meet-recorder) (Apache-2.0). See [LICENSE](LICENSE), [LICENSE-APACHE-mova-flow](LICENSE-APACHE-mova-flow) and [NOTICE](NOTICE).

Google Meet is a trademark of Google LLC. Meet Recorder is not affiliated with or endorsed by Google.
