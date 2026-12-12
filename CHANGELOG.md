# Changelog

## 1.2.1

- The extension is now called Earwitness: the extension name, the logo, the repository (`ickweb3/earwitness`; the old address redirects) and the package file. Settings, the `MeetRec` folder and recordings are unchanged; a chat notice saved under the earlier name is updated to the new one.

## 1.2.0

- Optional AssemblyAI transcription (off by default): uploads automatic audio recordings under your own API key, names speakers locally using the stereo channel split and Meet participant/caption timeline, and saves a `.md` transcript.
- User-chosen save folders inside Downloads: separate **Recordings folder** (default `MeetRec`) and **Transcripts folder** (default same as recordings) in Settings.

## 1.1.0

- Automatic audio recording of every Google Meet call: starts on join, stops on leave, no click.
- Stereo file: left = you, right = everyone else.
- `.json` next to each recording: participants, who spoke when, health report.
- Watchdog: detects a failed start, missing or lost chunks, a dead recorder and a silent channel during the call, restarts into a new file and alerts.
- Files go to `Downloads/MeetRec/`.
- New visual identity.

Based on OwnTape 1.0 (manual tab recording, crash-safe writer).
