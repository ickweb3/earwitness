# Meet Recorder privacy policy

Last updated: 2026-12-12

Meet Recorder does not collect, sell or transmit any personal data. It has no server, no user accounts, no analytics and no third-party code. The extension makes no network requests unless you turn on **Transcribe recordings** in Settings; when it is on, the audio of each automatic recording — and nothing else — is sent to `api.assemblyai.com` under your own API key, and AssemblyAI's terms apply.

## Recordings

- **Automatic audio.** While **Record calls automatically** is on (it is on by default), Meet Recorder records the audio of every Google Meet™ call you join in this browser: the audio that Meet sends from you and the audio that Meet plays to you. It starts when you join and stops when you leave. You can turn it off in Settings.
- **Manual video.** When you click **Start recording**, it records the picture and sound of the Meet tab and, if you turn it on, your microphone.
- While it records, the recording is written to the extension's private storage in your browser (the Origin Private File System). This protects the recording if the browser closes during the call.
- When the recording stops, Meet Recorder saves it as a `.webm` file in your chosen subfolder of Downloads (default `Downloads/MeetRec/`) and deletes the temporary copy. If a recording stopped before it was saved, the temporary copy stays in the browser until you click **Save file** or **Delete** in the popup. Uninstalling the extension also deletes it.
- The file name contains the date and time, the meeting title if the tab shows one, and the meeting code.

## The `.json` file next to a recording

For every automatic recording Meet Recorder saves a `.json` file in the same folder. It contains:

- the meeting title (from the tab title) and the meeting code;
- the start time, the duration and why the recording ended;
- **the names of the participants** that the Meet page showed during the call, and when each was first and last seen;
- **who spoke when** (name, start, end), if **Save speaker names** is on. For this, Meet Recorder turns on Meet captions on your screen and reads the speaker name of each caption. The caption text itself is not saved;
- a technical health report: sound levels of the two channels, lost or late audio chunks, restarts and watchdog events.

This file stays on your computer like the recording. Turn off **Save speaker names** in Settings if you do not want the speaking timeline.

## What Meet Recorder does in the Meet page

- A script runs inside the Meet page to reach the call audio. It changes nothing that the other participants can see or hear.
- A second script checks once per second whether the "Leave call" button is present, to know when a call starts and ends.
- It reads the names shown in participant tiles and the People panel, and the speaker names in captions (see above).
- If a recording has a problem, it shows a banner at the top of the Meet tab. Only you see it.
- **Chat notice (manual recording only).** If the chat notice is on, Meet Recorder writes your notice text into the Meet chat when you click **Start recording** or **Post the notice again**, and checks that it appeared by counting exact copies of your text in the chat panel. It does not keep any chat message. Automatic recording never posts in the chat.

## Transcripts (optional, off by default)

- By default **Transcribe recordings** is off and Meet Recorder makes no network requests.
- Turning it on asks Chrome for optional host access to `https://api.assemblyai.com/*`. While it is on and your AssemblyAI API key is set, the audio of each automatic recording — and nothing else — is uploaded to `api.assemblyai.com` under your own key. AssemblyAI's terms and privacy policy apply to that audio and transcript.
- The `.json` sidecar (participant names, speaking timeline and health report) is never uploaded; speaker naming runs locally in your browser after AssemblyAI returns the transcript. Manual video recordings are not transcribed.
- The finished transcript is saved locally as a `.md` file in your chosen transcripts folder (or the recording's folder by default).

## Settings

Your settings (including your AssemblyAI API key, if entered) are saved in the extension's local storage in your browser (`chrome.storage.local`). They never leave your computer, except that your API key is sent in the `authorization` header to `api.assemblyai.com` while transcription is turned on.

## Permissions

| Permission | Why Meet Recorder needs it |
|---|---|
| Host access to `https://meet.google.com/*` | Runs the recorder and the call detection in Meet pages. No other website is accessed. |
| Optional host access to `https://api.assemblyai.com/*` | Requested only when you turn on **Transcribe recordings**; sends automatic recording audio to AssemblyAI under your own key and fetches the transcript. |
| `offscreen` | Writes the recording to disk (and uploads audio when transcription is on) in a hidden extension page, so it continues when the popup is closed. |
| `downloads` | Saves the finished recordings, `.json` files and optional `.md` transcripts to your Downloads folder. |
| `storage`, `unlimitedStorage` | Keeps your settings, the recording state, recent transcript job status and the temporary copy of a recording in your browser. |
| `alarms` | Polls AssemblyAI periodically until an in-progress transcript finishes. |
| `notifications` | Tells you when a recording has a problem, or when an optional transcript is saved or fails. |
| `tabCapture` | Manual video recording: records the Meet tab after you click **Start recording**. |
| `activeTab`, `scripting` | Manual video recording: reads the window size of the tab and writes your chat notice. |

## "Copy details"

When the microphone does not work, the popup offers **Copy details**. Only when you click it, Meet Recorder copies a short technical text to your clipboard (version, error, permission state, video quality, browser version). Nothing is sent anywhere.

## Your responsibility

You decide which calls you record and you are responsible for telling the participants and getting their consent where the law requires it.

## Source code and contact

Meet Recorder is free and open source: https://github.com/ickweb3/meet-recorder. Questions and problems: https://github.com/ickweb3/meet-recorder/issues

Google Meet is a trademark of Google LLC. Meet Recorder is not affiliated with or endorsed by Google.
