# Auto Lyrics live song recognition

The product listens to live microphone or mixer audio and suggests songs and matching native lyric slides from the local FreeShow library. No project, selected song, reference performance or teaching pass is required for recognition. Recorded files are development fixtures, available only through the command-line replay harness.

## Run in the app

Choose the microphone or mixer input in AI transcription settings, install/select the local recognition model, and enable transcription. Open Auto Lyrics and enable **Suggest songs from live transcription**. Suggestions appear in Auto Lyrics and the expanded transcription panel. **Open song** opens a candidate for operator review.

Whisper medium is an optional local model download of approximately 950 MB. It uses the existing native sherpa-onnx runtime, pinned int8 weights and SHA-256 verification. Nemotron remains available. Whisper microphone capture starts after model loading completes.

Recognition searches all indexed, text-bearing songs in the local library, including custom song-icon categories. Opening a project can help select between similar versions of the identified song and applies project layout overrides. It does not whitelist that project's songs. With no project, matching uses the library show and its active layout. A URL alone does not add song lyrics to the library or supply recognition evidence.

The recognition path currently relies on audible words. Instrumental melody-only detection is not implemented. Song suggestions do not automatically project slides. The separate Teach & Follow tracker has different requirements: it follows a selected, taught arrangement.

## Actual audio replay

```sh
npm run test:lyrics:audio -- --engine whisper --audio /absolute/recording.m4a --library /absolute/full-library.json --models /absolute/whisper-model-directory --output /absolute/new-results-directory
```

The full-library export must contain a `songs` array with native `show_data`, `lyric_text`, `has_text`, `id` and `title`. The harness excludes ambiguous duplicate stable IDs and records the actual searchable count. It refuses to overwrite a result directory. November 20 remains held out during development.

FFmpeg decodes the original recording transiently to 16 kHz mono PCM, then feeds 100 ms blocks through the production recognition driver. No gain, enhancement, cached transcript or future lyrics enter recognition. Nemotron streams; Whisper currently decodes nonoverlapping 12-second windows. Events then pass through the app song matcher and native slide matcher. Result directories contain source/model identifiers, source snapshots, events and completion summaries. These are predictions, not verified annotations.

## Matching and behavior

Text-bearing songs in song-icon categories are searchable; archived categories and presentations are excluded. An off-thread index shortlists by word rarity and ranks ordered lyric overlap. Titles label results but do not supply lyric evidence. Current-window evidence is combined with up to thirty seconds of source-audio context. A continuity rule reduces weak song switches. Active-project arrangements receive preference only among sufficiently similar versions of the same song; global library search remains available.

Slide matching uses native active layouts, child slides and project layout overrides. Repeated matching slides retain ambiguity and alternatives. A possible matching slide is not a verified ideal projection cue. Recognizer errors, shared refrains and duplicate arrangements can produce wrong songs or slides.

Unicode normalization and word segmentation avoid an English-only index design. English singing is the initial acoustic evaluation target. The recognition engine language setting controls the recognizer; it does not establish quality across supported app languages.

Only finalized live events enter the index. Live results expire twelve seconds after receipt, with stale worker replies and deleted shows rejected. Development audio replays use source-audio timestamps and do not open a microphone or interact with audience outputs.

## Evidence and remaining limits

Actual full October 23 and October 30 recordings have been processed through the production Nemotron driver and the full lyric corpus. That engine failed the three user-reviewed passages. Native Whisper replays of all three reviewed audio excerpts search the full corpus: Firm Foundation and I hear the Savior say rank first; We Fall Down ranks first at the musical-work level, while its alternate library record precedes the service arrangement. Slide predictions contain the reviewed phrases; the repeated We Fall Down chorus remains ambiguous. These previously reviewed excerpts are development examples, not an independent accuracy benchmark.

A previous isolated Electron integration check completed native inference for the actual Jesus Paid It All clip and resolved I hear the Savior say with possible slide 1. Its recording-import UI has since been removed; recorded fixtures belong to the development CLI. The UI fixture contained three songs; the CLI audio runs used the full corpus. The long Whisper service runs exited with SIGTERM before EOF and are retained as partial runs, not full-service successes. No cause for that termination is established. Successful phrase/unit tests do not establish acoustic quality.

Whisper windowing imposes at least a window of acquisition delay and additional CPU inference time. Recognition can lag live audio on slower computers. Unknown-song rejection, melody-only recognition, complete service boundaries and ideal slide timing remain unvalidated. No custom acoustic model has been trained, and no automatic projection is added by song recognition. The separate Teach & Follow arrangement tracker remains available.
