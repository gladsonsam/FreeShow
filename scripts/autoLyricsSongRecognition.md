# Live song suggestions

Auto Lyrics now offers **Suggest songs from live transcription**, independently of the existing Teach & Follow arrangement tracker.

## Try it

1. Open Auto Lyrics and enable **Suggest songs from live transcription**.
2. Enable AI transcription using its existing controls and configure its microphone/local model. This change reuses the existing transcription engine; it does not install another recognizer or open another microphone.
3. Candidate songs appear in Auto Lyrics and in the expanded transcription panel. **Open song** selects the song for operator review; it does not project a slide. Existing project layout overrides are respected by the normal open-show action.

No teaching pass is required for song suggestions. The separate arrangement follower remains available; new settings default to suggestion mode.

## Implementation

The lyric cache supplies text-bearing songs from built-in and custom categories whose icon is `song`. Archived categories and non-song presentations are excluded. The UI reports the number of searchable records, not the total library size. Cache/show/category changes refresh the index; usage timestamp changes alone do not rebuild it.

A dedicated worker maintains a word index and an ordered phrase matcher. Corpus word rarity shortlists candidates; ordered word overlap ranks bounded lyric windows. Titles are labels, not recognition evidence. Latin single-letter noise is ignored, runaway repetition/generic one-word refrains abstain, and raw similarities are never displayed as calibrated confidence percentages.

Unicode normalization preserves combining marks. `Intl.Segmenter` supplies word boundaries for scripts without spaces; no language-specific song list or pronunciation substitutions are built in. English singing is the initial evaluation target. Text segmentation tests in other scripts do not establish acoustic recognition support or production quality in those languages.

Only finalized transcript events enter recognition. One worker query may be in flight with at most one latest pending query. Superseded results, deleted songs, capture failures, disabled listening and expired transcript evidence cannot retain suggestions. Suggestions expire twelve seconds after the relevant transcript was received. This is **receipt time**, not a measurement of when the original audio was sung; recognition latency inside the existing STT engine remains outside this component.

## Validation and limits

- Retrieval and lifecycle tests cover reviewed English phrases, imperfect transcripts, generic/repeated input, Unicode segmentation, custom song categories, stale responses, deletion, capture failure and shutdown.
- The existing arrangement-following tests remain passing.
- Frontend production bundling passes and emits the recognition worker. The repository-wide Svelte check reports unrelated errors; changed files had no reported errors at the integration check.
- A local full-library matcher run searched more than ten thousand native-text records. The reviewed development fragments retrieve the expected songs, including alternate We Fall Down library records. This is not an independent accuracy benchmark.

Live microphone behavior, the existing recognizer's singing accuracy, unknown-song rejection and multilingual performance need further end-to-end validation. The stronger Whisper model evaluated in the research harness is **not** bundled by this change; the app still uses its existing STT backend. Candidates can be ambiguous across songs/versions, and no automatic song or slide selection is implemented by recognition.
