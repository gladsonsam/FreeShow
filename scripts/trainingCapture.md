# Training capture

Settings → Smart → Training data capture enables local append-only JSONL journals under the FreeShow data folder, `TrainingLogs/YYYY-MM-DD/`. The folder date is UTC. Each app/logging session has a unique file; entries have a session ID, increasing sequence, UTC milliseconds/ISO time and main-process monotonic nanoseconds. Records are flushed to disk individually. Audio is never stored inside the journal; see "Audio" below for the optional recording beside it.

Output-state events are collected independently of AI being enabled. They include renderer UTC and monotonic observation times, renderer session, output ID, enable/active/visibility and layer state, plus show/layout/slide identifiers. Content-addressed lyric snapshots preserve the native text/layout at observation time. Cache edits produce `snapshot_updated` records. Repeated notifications of identical state are suppressed; leaving a slide and returning is retained. Auto Lyrics actions and trusted UI events are distinguished where known; other sources remain `unknown`.

These are logical state observations, **not rendered-frame acknowledgements or certified sung-word onsets**. Native text does not certify dynamic substitutions or the historical audience view. Operator and automatic slide changes are useful weak labels, not unquestioned ground truth.

When live transcription is running, final decoder segments are also journaled with engine/model/language, transcription-session ID and unverified-machine annotation status. Audio anchors map cumulative 16 kHz PCM samples to IPC receipt UTC every five seconds. Capture/device/IPC latency is uncalibrated; decoder windows are not word alignments. Transcripts do not start a second recognizer. Turning AI off leaves output/OBS capture running but produces no transcripts. Enabling capture during an existing transcription session retains metadata on subsequent segments and anchors.

Optional OBS WebSocket v5 observation sends only `GetRecordStatus` and `GetRecordDirectory` and subscribes to output events. Two-second duration samples include request/response UTC and round-trip time. Recording events preserve pauses/stops/file changes; IDs group observed recording sessions. Late attachment/reconnection is explicitly uncertain. OBS commonly supplies the recording file path only when recording stops or a file changes. Keep the OBS master and these logs together; align using recording duration anchors and validate clock offset/latency before training. No start/stop/pause or scene-control commands are sent. Auth passwords, if supplied, use Electron safeStorage and are never journaled.

Local validation covers append-only retention beyond the existing usage-report limit, snapshot deduplication, actual output-store changes, clears/returns/cache edits, authenticated read-only OBS events, and final transcript flush ordering. Use development audio replay for recognition evaluation; do not inject test slides on an active church output.

## Audio

"Record the audio Smart detection hears" (`trainingCapture.recordAudio`) saves the recognizer's own input as 16 kHz mono WAV beside the journal, about 115 MB an hour. With OBS observation on, it records only while OBS records. `audio_file_start` and `audio_file_end` place it on the journal clock. It stops when less than 5 GB is free. A file cut short by a power loss still plays.

## Predictions

With transcription running, the journal also holds what Smart detection thought, including in quiet mode, where the operator sees nothing:

- `song_prediction`: for every heard passage, the song and slide it would have had on screen, why, and any suggestion.
- `song_suggestion_response`: opened, dismissed, expired, or put on screen another way.
- `scripture_suggestion`: each scripture match.
- `microphone`: the input that was really opened, and whether the saved one was missing.

`scripts/serviceReplay.md` compares these services with the operator's choices.

## Windows configuration encoding

The store reader accepts a leading UTF-8 BOM in config/settings JSON, including changes made while the app runs. Windows PowerShell 5 `Set-Content -Encoding UTF8` writes this prefix; the previous strict parser then rejected config reads, breaking show-loading IPC as well as capture. Prefer the app UI to configure capture. If an external maintenance tool must write JSON, write UTF-8 without a BOM and only while the app is closed. The Windows installer workflow now launches the packaged app with an isolated profile, injects this exact BOM, and verifies native show loading and output journaling before uploading the artifact.
