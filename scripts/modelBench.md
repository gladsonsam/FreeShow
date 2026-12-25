# Model bench

Runs several speech models over the same recorded services and compares them on what the app needs: how fast they are, how much of the singing they hear, and how many slide changes they would have marked in time.

```sh
npm run test:models -- --bench <bench.json>
```

The app's own listening loop (`ParakeetDriver`) runs unchanged with each model under it, and the transcripts are scored by the service replay (`scripts/serviceReplay.md`). Models load through sherpa-onnx; the kind of model is recognised from the files in its folder.

`bench.json` stays outside the repository, next to the recordings. Paths are relative to it.

```json
{
    "runtime": "runtime/node_modules",
    "out": "results",
    "models": [
        { "name": "parakeet-v2", "dir": "parakeet-tdt-0.6b-v2-int8" },
        { "name": "nemotron-stream", "dir": "nemotron-streaming", "streaming": true }
    ],
    "clips": [
        {
            "name": "friday",
            "audio": "2026-12-25.wav",
            "log": "journal.jsonl",
            "config": "config",
            "shows": "Shows",
            "from": 230,
            "to": 1290,
            "reading": { "from": 1148, "to": 1262, "text": "luke-1.txt" }
        }
    ]
}
```

`runtime` is a `node_modules` folder with `sherpa-onnx-node` and its platform package. `reading` is optional: a passage read aloud whose exact words are known.

Options:

- `--models a,b --clips friday`: only these.
- `--speed`: a minute and a half of one clip, for timing alone. Run it on the computer that will do the work, with nothing else running.
- `--threads 2`: instead of what the app would choose.
- `--slower 1.5`: score as if every decode took this much longer, for a slower computer.
- `--again`: transcribe again. Finished transcripts are reused otherwise.

## Reading the result

- `decodeMs`: the time for one twelve second window; for a streaming model, one step. `busyPercent` is the share of real time spent decoding. Above about 60 the app starts listening less often.
- `lyricWordsHeardPercent`: words of the slides shown that were heard while they were up. `wrongWordsPercent`: words heard during a song that are nowhere in it. The band repeats and skips lines, so these only compare models.
- `readingErrorPercent`: word error rate on the passage read aloud, with one or two slips by the reader included.
- `hintedInTime` of `changes`, `medianLeadSeconds`, `followed` of `hints`, `songsUnwanted`: as in the service replay.

A few changes more or less in one service is chance. Trust a difference that shows up in several services.
