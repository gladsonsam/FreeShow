# Auto Lyrics live song recognition

The product listens to live microphone or mixer audio and suggests songs and matching native lyric slides from the local FreeShow library. No project, selected song, reference performance or teaching pass is required for recognition. Recorded files are development fixtures, available only through the command-line replay harness.

## Run in the app

Open **Settings → Smart**, enable Smart assistance, choose the shared recognition engine and microphone, and enable **Detect songs from live audio** beside the scripture options. If the selected model is missing, model setup opens so it can be downloaded. A compact song suggestion appears above the listening indicator even when its panel is closed. Full suggestions also appear in Smart settings, Auto Lyrics and the expanded transcription panel. **Open song** opens a candidate for operator review. No audience output is changed by recognition.

There is one active recognizer for both scripture and songs. Switching the engine stops the previous session before starting the selected one. Enabling Auto Lyrics preserves an explicit engine selection and recommends Whisper for a fresh setup. Nemotron remains selectable for speech. Model choice affects the recognition speed and accuracy of both detectors. Scripture book/chapter/verse accuracy with Whisper has not yet been benchmarked on the church recordings.

Whisper medium is an optional local model download of approximately 950 MB. It uses the existing native sherpa-onnx runtime, pinned int8 weights and SHA-256 verification. Nemotron remains available. Whisper microphone capture starts after model loading completes. Both drivers use upstream's optional platform runtime download; the app no longer assumes the native package is bundled.

Recognition searches all indexed, text-bearing songs in the local library, including custom song-icon categories. Opening a project can help select between similar versions of the identified song and applies project layout overrides. It does not whitelist that project's songs. With no project, matching uses the library show and its active layout. A URL alone does not add song lyrics to the library or supply recognition evidence.

The recognition path currently relies on audible words. Instrumental melody-only detection is not implemented. Song suggestions do not automatically project slides. The separate Teach & Follow tracker has different requirements: it follows a selected, taught arrangement.

## Actual audio replay

```sh
npm run test:lyrics:audio -- --engine whisper --audio /absolute/recording.m4a --library /absolute/full-library.json --models /absolute/whisper-model-directory --output /absolute/new-results-directory
```

The full-library export must contain a `songs` array with native `show_data`, `lyric_text`, `has_text`, `id` and `title`. The harness excludes ambiguous duplicate stable IDs and records the actual searchable count. It refuses to overwrite a result directory. November 20 remains held out during development.

FFmpeg decodes the original recording transiently to 16 kHz mono PCM, then feeds 100 ms blocks through the production recognition driver. No gain, enhancement, cached transcript or future lyrics enter recognition. Nemotron streams; Whisper currently decodes nonoverlapping 12-second windows. Events then pass through the app song matcher and native slide matcher. Result directories contain source/model identifiers, source snapshots, events and completion summaries. These are predictions, not verified annotations.

## Matching and behavior

Text-bearing songs in song-icon categories are searchable; archived categories and presentations are excluded. An off-thread index shortlists by word rarity and ranks ordered lyric overlap. Titles label results but do not supply lyric evidence. Current-window evidence is combined with up to thirty seconds of context. Sound labels and decoder loops are removed first (`heardWords.ts`).

`songAdvisor.ts` decides whether to interrupt the operator, and normally does not:

- The song on screen is never suggested, nor is another copy of it. Copies are recognized by shared lyrics, not by title.
- Another song has to explain the words clearly better than the one on screen, in two passages in a row. Songs in the open project need less evidence than the rest of the library.
- Each song is suggested once. It is not repeated within ten minutes of being shown or suggested, nor after being dismissed.
- Among copies, the project's version wins, then the one most recently used.

While a song is on screen, `slideFollower.ts` estimates which slide is being sung. That estimate is only logged; it does not change outputs.

## Slide suggestions

With the Parakeet model (NVIDIA Parakeet TDT 0.6b v2, English only), `ParakeetDriver.ts` decodes the last twelve seconds again every three seconds, with a time for each word. `slideHint.ts` finds those words in the song on screen and says which slide is needed, early enough to press the key during the last line.

- That slide gets an outline in the AI colors in the slide list. Nothing is shown when the right words are already up.
- Words that only another arrangement of the song has appear beside the AI button, like a Bible suggestion. Clicking it opens that arrangement on that slide. This also works for three minutes after the operator has left the song.
- The next slide is marked when heard once; any other slide has to be heard twice.
- Outputs only change when the operator clicks. Each suggestion is logged as `slide_suggestion`; `scripts/serviceReplay.md` explains how to compare them with the operator.

The constants were tuned on one service (11 December 2026) and then checked on two others.

### Following the lyrics letter by letter

With the optional lyrics follower installed (Settings, Smart, speech model setup), slides come from a second model that never writes words down. `LyricsDriver.ts` runs `w2v-bert-2.0-music-lyrics-ctc` (MIT), trained on singing over full bands, on the last eight seconds every two seconds while a song is on screen. It gives the likelihood of every letter in every 20 ms. `lyricFollower.ts` compares those with the lyrics of the song that is up:

- Every letter of the song has a probability of being the one sung now. New sound moves it along; the end of a slide usually leads to the next one, but may repeat or jump. A slide change by the operator moves it too, without overruling what is heard.
- From the singing pace it works out when the next slide is needed, so a result that is two seconds late does little harm.
- Each window is also scored as a whole, per letter heard. Talking, or another song than the one on screen, fits badly, and then nothing is marked.

It runs in its own process, on OpenVINO: on the graphics of an Intel processor if there is one, otherwise on the processor. On the church PC (i7-13700T held at 1.2 GHz) one window takes 0.9 seconds on the graphics, next to Parakeet; ONNX Runtime needed 9 on the processor, which is far too late. Parakeet keeps listening for songs and Bible references, and takes over slide suggestions when the follower has been silent for ten seconds.

Its constants were chosen on 4 and 11 December 2026. Changes marked in time by the strict count in `scripts/serviceReplay.md`:

| Recording                        | Next slide after a fixed time | Words (Parakeet) | Letters  |
| -------------------------------- | ----------------------------- | ---------------- | -------- |
| 2 December, not looked at before | 20 of 42                      | 17 of 42         | 30 of 42 |
| 25 December, not tuned on        | 6 of 21                       | 15 of 21         | 17 of 21 |
| 4 December, tuned on             | 21 of 43                      | 23 of 43         | 34 of 43 |
| 11 December, tuned on            | 13 of 40                      | 26 of 40         | 27 of 40 |

What is left is mostly jumps back to an earlier slide, which nobody can hear before they are sung, and the operator trying several slides.

**Quiet mode** (Settings, Smart) listens and logs but shows and presents nothing. Use it for a few services, then compare with `npm run test:service` (`scripts/serviceReplay.md`) before turning suggestions back on.

Unicode normalization and word segmentation avoid an English-only index design. English singing is the initial acoustic evaluation target. The recognition engine language setting controls the recognizer; it does not establish quality across supported app languages.

Only finalized live events enter the index. Results older than twelve seconds are not shown, a suggestion stays for twenty-five, and deleted shows are rejected. Live Whisper uses acknowledged audio blocks and keeps at most twelve seconds waiting for a busy recognizer. When overloaded, older queued samples are dropped and the driver advances its source clock, rather than slowly replaying the entire service. Pausing, disabling or changing inputs invalidates stale startup results. Missing-model recovery retries when the download finishes. Development audio replays use source-audio timestamps and do not open a microphone or interact with audience outputs.

## Development integration

The branch includes both origin/dev and upstream/dev through FreeShow 1.6.8-beta.6 (upstream 043eca5f). Whisper now uses the optional native runtime introduced upstream. Production recognition workers are bundled inline with an explicit worker CSP so they load from Electron file URLs. The shared microphone adapter accepts both legacy raw PCM and upstream's buffer/level packet format.

## Live microphone verification

A Linux Electron smoke test enabled detection through Smart settings and fed the actual Jesus Paid It All excerpt through Chromium's simulated microphone. It exercised AudioWorklet PCM capture, IPC, the native Whisper 2.0.1 runtime, the production worker and the full snapshotted church library, with no project selected. The app suggested I hear the Savior say and its first verse slide, including the compact suggestion card with the transcription panel closed. This confirms that microphone-to-suggestion flow on this excerpt. Windows device capture, long-service accuracy and scripture book/chapter/verse accuracy still need field validation.

The merged branch passes all 240 unit tests, frontend production bundling and the Electron TypeScript build. The repository-wide Svelte check reports 199 errors outside the changed files. Recorded excerpts remain development fixtures; there is no recording-import flow in the product.

## Evidence and remaining limits

Actual full October 23 and October 30 recordings have been processed through the production Nemotron driver and the full lyric corpus. That engine failed the three user-reviewed passages. Native Whisper replays of all three reviewed audio excerpts search the full corpus: Firm Foundation and I hear the Savior say rank first; We Fall Down ranks first at the musical-work level, while its alternate library record precedes the service arrangement. Slide predictions contain the reviewed phrases; the repeated We Fall Down chorus remains ambiguous. These previously reviewed excerpts are development examples, not an independent accuracy benchmark.

A previous isolated Electron integration check completed native inference for the actual Jesus Paid It All clip and resolved I hear the Savior say with possible slide 1. Its recording-import UI has since been removed; recorded fixtures belong to the development CLI. The UI fixture contained three songs; the CLI audio runs used the full corpus. The long Whisper service runs exited with SIGTERM before EOF and are retained as partial runs, not full-service successes. No cause for that termination is established. Successful phrase/unit tests do not establish acoustic quality.

Whisper windowing imposes at least a window of acquisition delay and additional CPU inference time. Recognition can lag live audio on slower computers. Unknown-song rejection, melody-only recognition, complete service boundaries and ideal slide timing remain unvalidated. No custom acoustic model has been trained, and no automatic projection is added by song recognition. The separate Teach & Follow arrangement tracker remains available.

### Hearing Bible references at once

Parakeet hears twelve seconds at a time and sends final text in blocks of six seconds, held back three seconds until the words stop changing. That steadies song recognition, but a Bible reference needed about eleven seconds to appear. With the optional quick listening model, `QuickDriver.ts` runs the same Parakeet model on Intel graphics over the last five seconds: at every pause of a quarter of a second, and once a second through unbroken speech (every three while the lyrics follower is at work). Those words go out as interim text and are searched for references right away; quotes are searched for every two seconds.

After fifteen seconds quick listening has heard everything the slower engine has, and writes the final text too. The engine on the processor then only looks for songs, which takes one twelve second window every twelve seconds instead of every three: in three services that found the same songs at the same moments. It goes back to normal if the graphics fail or stop answering. On the church PC that engine used five processor cores without a break. Quick listening cannot find the songs as well: with five seconds of context it mishears singing much more, and needed up to two and a half minutes longer to be sure of a song.

Bible search runs in its own worker (`bibleSearch.worker.ts`). It used to share a thread with the window: on the church PC a passage of 120 words took 3.6 seconds to compare with one Bible, so five minutes of a service froze the window 43% of the time.

On fifteen references in the service of 11 December 2026, replayed with the answer time measured on the church PC, all were found, half of them within 0.6 seconds of the last word. Small streaming models (Zipformer, Fast Conformer, Kroko) misheard most of them; streaming Nemotron 0.6b understood them, but needs more processor than that PC has to spare.

Without the model, or without Intel graphics, Parakeet's own unfinished text is used, which takes three to six seconds.
