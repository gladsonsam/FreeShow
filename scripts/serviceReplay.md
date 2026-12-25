# Service replay

Compares what Smart detection would have done in a real service with what the operator actually showed. It runs the same matcher as the app on a training journal (`scripts/trainingCapture.md`). It never touches outputs.

```sh
npm run test:service -- --log <journal.jsonl> --config <folder>
```

`--config` is a folder with copies of `cache.json`, `shows.json`, `settings_synced.json` and `projects.json` from the FreeShow data folder.

Without `--audio` it replays the transcript in the journal, if Smart detection was on. To transcribe a recording instead:

```sh
npm run test:service -- --log <journal.jsonl> --config <folder> --audio <recording> --models <whisper model folder> --from 200 --to 1900
```

The recording is either the OBS file or the WAV FreeShow saved. The journal has its start time, so keep the original file name; the extension may differ. Transcripts are cached in `transcripts/` beside the audio.

Add `--engine parakeet --models <parakeet model folder>` to transcribe the way the app does with Parakeet: overlapping windows, which slide hints need. `--shows <FreeShow Shows folder>` lets the replay offer verses from arrangements that were not on screen.

Add `--engine lyrics --models <lyrics-follower model folder> --runtime <onnxruntime folder>` to follow the lyrics letter by letter instead (`bin/lyrics-follower/models` and `bin/onnxruntime` in the FreeShow data folder). Songs are not detected this way, only slides.

Options:

- `--after 19:00 --before 19:30`: score only this part (Perth time). Rehearsals are in the journal too.
- `--blind`: hide the operator's screen from the matcher, to test whether it finds songs by ear alone.
- `--unplanned`: ignore the set list.
- `--latency 3000`: milliseconds from the end of a passage to its result.
- `--verbose`, `--report out.json`.

## Reading the result

- `suggestions.unwanted`: the operator did not show that song within 90 seconds. This is what made volunteers turn the feature off; aim for zero.
- `slides.sameWordsAsOperatorPercent`: share of song time when the predicted slide had the same words as the operator's. Compare with `ifNeverAdvancedPercent`, the score for doing nothing.
- `slides.medianLagSeconds`: positive means later than the operator.

- `slideHints`: slides marked for the operator. Compare methods with `timed` and `wrongSeconds`: `timed` counts the operator's `changes` within a song that were marked at most eight seconds before they pressed and still were when they did, and `wrongSeconds` is how long marks were up that led to nothing. `hintedInTime` is an older, kinder count that marking the next slide after a fixed time also does well on. `hintedInTime` counts the operator's `changes` within a song that were marked before they pressed; `medianLeadSeconds` is how long before. `followed` is how many hints the operator acted on within 15 seconds. Without `--audio` this scores what the app marked live.
- `scripture`: suggestions the app logged live, and how many were in a chapter the operator showed within five minutes. `operatorPassages` and `detected` are the reverse: passages the operator showed, and how many the app heard. This part needs a journal recorded with Smart detection on; it is not recomputed from audio.

The operator is the reference, not the truth. They can be late, or skip a slide on purpose.

Tune on some services and keep others aside. A service that was used to pick thresholds says little about the next one.
