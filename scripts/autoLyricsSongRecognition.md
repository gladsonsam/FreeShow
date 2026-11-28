# Auto Lyrics audio recognition

Auto Lyrics can process an MP3, M4A, WAV or another FFmpeg-supported recording locally and return timestamped song and native slide suggestions. The same song matcher also consumes live recognition events. Neither mode requires a teaching recording for each song.

## Run in the app

Open Auto Lyrics using the microphone button beside the output controls. Under **Identify songs and slides from a recording**, choose a file, recognition engine and language code, install the local model if needed, and select **Process recording**. Results show song titles, possible slide numbers and lyric text. Export preserves timestamps, song/show IDs, layout/slide IDs and alternatives. **Open song** opens the show for review. Processing a recording does not project its suggestions.

Whisper medium is an optional local model download of approximately 950 MB. It uses the existing native sherpa-onnx runtime, pinned int8 weights and SHA-256 verification. Nemotron remains available. For live input, select Whisper medium in the AI model manager, then enable transcription and **Suggest songs from live transcription** in Auto Lyrics. Model loading completes before Whisper microphone capture starts.

## Actual audio replay

```sh
npm run test:lyrics:audio -- --engine whisper --audio /absolute/recording.m4a --library /absolute/full-library.json --models /absolute/whisper-model-directory --output /absolute/new-results-directory
```

The full-library export must contain a `songs` array with native `show_data`, `lyric_text`, `has_text`, `id` and `title`. The harness excludes ambiguous duplicate stable IDs and records the actual searchable count. It refuses to overwrite a result directory. November 20 remains held out during development.

FFmpeg decodes the original recording transiently to 16 kHz mono PCM, then feeds 100 ms blocks through the production recognition driver. No gain, enhancement, cached transcript or future lyrics enter recognition. Nemotron streams; Whisper currently decodes nonoverlapping 12-second windows. Events then pass through the app song matcher and native slide matcher. Result directories contain source/model identifiers, source snapshots, events and completion summaries. These are predictions, not verified annotations.

## Matching and behavior

Text-bearing songs in song-icon categories are searchable; archived categories and presentations are excluded. An off-thread index shortlists by word rarity and ranks ordered lyric overlap. Titles label results but do not supply lyric evidence. Current-window evidence is combined with up to thirty seconds of source-audio context. A continuity rule reduces weak song switches. Active-project arrangements receive preference only among sufficiently similar versions of the same song; global library search remains available.

Slide matching uses native active layouts, child slides and project layout overrides. Repeated matching slides retain ambiguity and alternatives. A possible matching slide is not a verified ideal projection cue. Recognizer errors, shared refrains and duplicate arrangements can produce wrong songs or slides.

Unicode normalization and word segmentation avoid an English-only index design. English singing is the initial acoustic evaluation target. The language input controls the recognizer; it does not establish quality across supported app languages.

Only finalized live events enter the index. Live results expire twelve seconds after receipt, with stale worker replies and deleted shows rejected. Audio-file runs use source-audio timestamps and separate utility processes. Cancelled or superseded file sessions cannot publish new results. Recording replay does not take over live microphone capture.

## Evidence and remaining limits

Actual full October 23 and October 30 recordings have been processed through the production Nemotron driver and the full lyric corpus. That engine failed the three user-reviewed passages. Native Whisper replays of all three reviewed audio excerpts search the full corpus: Firm Foundation and I hear the Savior say rank first; We Fall Down ranks first at the musical-work level, while its alternate library record precedes the service arrangement. Slide predictions contain the reviewed phrases; the repeated We Fall Down chorus remains ambiguous. These previously reviewed excerpts are development examples, not an independent accuracy benchmark.

An isolated Electron integration run imported the actual Jesus Paid It All clip through the UI, completed native inference and displayed I hear the Savior say with possible slide 1. That UI fixture contained three songs; the separate CLI audio runs used the full corpus. The long Whisper service runs exited with SIGTERM before EOF and are retained as partial runs, not full-service successes. No cause for that termination is established. Successful phrase/unit tests do not establish acoustic quality.

Whisper windowing imposes at least a window of acquisition delay and additional CPU inference time. Recognition can lag live audio on slower computers. Unknown-song rejection, melody-only recognition, complete service boundaries and ideal slide timing remain unvalidated. No custom acoustic model has been trained, and no automatic projection is added by song recognition. The separate Teach & Follow arrangement tracker remains available.
