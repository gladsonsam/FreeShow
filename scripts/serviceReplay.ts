// Compares what Smart detection would have done in a real service with what the operator did.
// See scripts/serviceReplay.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { replayAudioFile } from "../src/electron/ai/stt/replayAudioFile"
import { lyricSlides, type LyricSlide } from "../src/frontend/audio/lyrics/lyricSlides"
import { SlideHinter, slidesOnlyIn, type HeardWord } from "../src/frontend/audio/lyrics/slideHint"
import { SongAdvisor, type AdvisorDocument } from "../src/frontend/audio/lyrics/songAdvisor"
import { sameLyrics } from "../src/frontend/audio/lyrics/songVersions"

const args = process.argv.slice(2)
const engine = args.includes("--engine") ? args[args.indexOf("--engine") + 1] : "whisper"
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : "")
const LATENCY_MS = Number(option("--latency") || (engine === "parakeet" ? 2000 : 3000))
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""))
const clock = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(11, 19)
// Windows paths come from the church PC; the audio may have been extracted to another format.
const stem = (path: string) => (path.split(/[\\/]/).pop() || "").replace(/\.[^.]+$/, "")
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim() // prettier-ignore

interface Segment {
    text: string
    startMs: number
    endMs: number
    seenUtc: number // when the operator could have seen a result
    words?: HeardWord[]
}
interface Shown {
    utc: number
    id: string
    title: string
    layoutId: string
    index: number
    text: string
    slides: LyricSlide[]
}

function readLog(file: string) {
    return readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line) => {
            try {
                return line ? [JSON.parse(line)] : []
            } catch {
                return [] // power loss can cut the last line short
            }
        })
}

// The main output only; null means nothing or something that isn't a show (scripture, media).
function operatorTimeline(rows: any[], outputId: string) {
    const snapshots = new Map<string, any>()
    const timeline: { utc: number; shown: Shown | null }[] = []
    for (const { type, data, utcMs } of rows) {
        if (type === "lyric_snapshot") snapshots.set(data.snapshotId, data.content)
        if (type !== "output_state" || data.outputId !== outputId) continue
        const content = data.state?.slide ? snapshots.get(data.snapshotId) : null
        const utc = data.observedUtcMs || utcMs
        const shown = content?.showId && content.layoutSlides?.length ? { utc, id: content.showId, title: content.title || "", layoutId: content.layoutId || "", index: content.slideIndex ?? 0, text: content.text || "", slides: content.layoutSlides } : null
        const last = timeline[timeline.length - 1]?.shown
        if (timeline.length && last?.id === shown?.id && last?.index === shown?.index) continue
        timeline.push({ utc, shown })
    }
    return timeline
}

// Scripture is shown as a temporary slide, with the reference as text on it: "James 1:9-11NKJV".
const REFERENCE = /((?:[1-3]\s)?[\p{L}\p{M}][\p{L}\p{M} ]*?) (\d+):(\d+)(?:-(\d+))?/u
const parseReference = (text: string) => {
    const [, book, chapter, from, to] = text.match(REFERENCE) || []
    // "Psalm" or "Psalms" depends on the translation
    return book ? { text: `${book} ${chapter}:${from}${to ? `-${to}` : ""}`, chapter: `${book.trim().toLowerCase().replace(/s$/, "")} ${chapter}` } : null
}
function operatorScripture(rows: any[], outputId: string) {
    const shown: { utc: number; text: string; chapter: string }[] = []
    for (const { type, data, utcMs } of rows) {
        const slide = type === "output_state" && data.outputId === outputId && data.state?.slide
        if (!slide || slide.id !== "temp") continue
        const texts = (slide.tempItems || []).map((item: any) => (item.lines || []).flatMap((line: any) => (line.text || []).map((part: any) => part.value || "")).join(""))
        const reference = parseReference(texts[texts.length - 1] || "")
        if (reference && shown[shown.length - 1]?.text !== reference.text) shown.push({ utc: data.observedUtcMs || utcMs, ...reference })
    }
    return shown
}
// What the app logged live, against the passages the operator put up around the same time.
function compareScripture(rows: any[], outputId: string, start: number, end: number) {
    const inside = <T extends { utc: number }>(list: T[]) => list.filter(({ utc }) => utc >= start && utc <= end)
    const operator = operatorScripture(rows, outputId)
    const popups = inside(rows.filter((row) => row.type === "scripture_suggestion" && row.data.type === "scripture").flatMap((row) => ({ utc: row.utcMs as number, kind: row.data.scriptureMatchType === "content" ? "quote" : "reference", text: row.data.content as string, chapter: parseReference(row.data.content)?.chapter })))
    const near = (a: { utc: number; chapter?: string }, b: { utc: number; chapter?: string }) => a.chapter === b.chapter && Math.abs(a.utc - b.utc) < 5 * 60000
    const passages = inside(operator).filter((entry, i, all) => all.findIndex((other) => other.chapter === entry.chapter && Math.abs(other.utc - entry.utc) < 5 * 60000) === i)
    return {
        popups: popups.map((popup) => ({ ...popup, shownByOperator: operator.some((entry) => near(popup, entry)) })),
        passages: passages.map((passage) => ({ ...passage, detected: popups.some((popup) => near(popup, passage)) }))
    }
}

interface Hint {
    from: number
    to: number
    id: string
    text: string
    otherLayout: boolean
}
// The show files hold every arrangement; the journal only has the one that was on screen.
function loadShowFiles(dir: string) {
    if (!dir) return new Map<string, any>()
    return new Map<string, any>(
        readdirSync(dir)
            .filter((name) => name.endsWith(".show"))
            .map((name) => readJson(join(dir, name)))
    )
}
// What the app marked live, when it logged that.
function loggedHints(rows: any[]) {
    const hints: Hint[] = []
    for (const { type, data, utcMs } of rows) {
        if (type !== "slide_suggestion") continue
        const last = hints[hints.length - 1]
        if (last && !last.to) last.to = utcMs
        if (data.suggestion) hints.push({ from: utcMs, to: 0, id: data.suggestion.showId, text: plain(data.suggestion.text), otherLayout: data.suggestion.otherLayout })
    }
    return hints
}
function replayHints(windows: Segment[], timeline: { utc: number; shown: Shown | null }[], shows: Map<string, any>) {
    const hinter = new SlideHinter()
    const hints: Hint[] = []
    let position = 0
    for (const { words, endMs, seenUtc } of windows) {
        while (position < timeline.length && timeline[position].utc <= seenUtc) {
            const { shown, utc } = timeline[position++]
            const last = hints[hints.length - 1]
            if (last && !last.to) last.to = utc
            const show = shown && shows.get(shown.id)
            const others = Object.keys(show?.layouts || {})
                .filter((id) => id !== shown!.layoutId)
                .map((id) => lyricSlides(show, id))
            hinter.setSong(shown && { id: shown.id, layoutId: shown.layoutId, index: shown.index, slides: shown.slides, others: slidesOnlyIn(others, shown.slides) })
        }
        const hint = hinter.receive(words || [], endMs + LATENCY_MS)
        const last = hints[hints.length - 1]
        if (hint && last && !last.to && last.id === hint.showId && last.text === plain(hint.text)) continue
        if (last && !last.to) last.to = seenUtc
        if (hint) hints.push({ from: seenUtc, to: 0, id: hint.showId, text: plain(hint.text), otherLayout: hint.otherLayout })
    }
    return hints
}
// A change counts as hinted when the right words were marked before the operator pressed.
function compareHints(hints: Hint[], timeline: { utc: number; shown: Shown | null }[], start: number, end: number) {
    const words = (shown?: Shown | null) => plain(shown?.slides.find((slide) => slide.index === shown.index)?.text || "")
    const inside = hints.filter((hint) => hint.from >= start && hint.from <= end)
    const leads: number[] = []
    let changes = 0
    timeline.forEach(({ utc, shown }, i) => {
        const before = timeline[i - 1]?.shown
        const text = words(shown)
        if (!shown || before?.id !== shown.id || !text || words(before) === text || (timeline[i + 1]?.utc ?? end) - utc < 5000 || utc < start || utc > end) return
        changes++
        const hint = inside.filter((hint) => hint.id === shown.id && hint.text === text && hint.from <= utc + 1000 && hint.from > utc - 30000 && (hint.to || end) >= utc - 4000).pop()
        if (hint) leads.push((utc - hint.from) / 1000)
    })
    leads.sort((a, b) => a - b)
    const list = inside.map((hint) => ({ ...hint, followed: timeline.some(({ utc, shown }) => shown?.id === hint.id && words(shown) === hint.text && utc >= hint.from - 1000 && utc <= hint.from + 15000) }))
    return { changes, hintedInTime: leads.length, medianLeadSeconds: leads[Math.floor(leads.length / 2)] ?? null, hints: list.length, followed: list.filter((hint) => hint.followed).length, otherLayout: list.filter((hint) => hint.otherLayout).length, list }
}

function loadLibrary(dir: string, before: number): AdvisorDocument[] {
    const shows = readJson(join(dir, "shows.json"))
    const text = readJson(join(dir, "cache.json")).text
    const categories = readJson(join(dir, "settings_synced.json")).categories
    return Object.entries<any>(shows).flatMap(([id, show]) => {
        const category = categories[show.category || ""]
        if (category?.isArchive || (show.category !== "song" && category?.icon !== "song") || !text[id]?.trim()) return []
        const used = show.timestamps?.used || 0
        // later use must not leak into the service being replayed
        return [{ id, title: show.name, text: text[id], used: used < before ? used : 0 }]
    })
}

async function transcribe(audio: string, models: string, cache: string, fromMs: number, toMs: number) {
    if (existsSync(cache))
        return readLog(cache) as {
            text: string
            startMs: number
            endMs: number
            tookMs: number
            words?: HeardWord[]
        }[]
    const segments: { text: string; startMs: number; endMs: number; tookMs: number; words?: HeardWord[] }[] = []
    let last = performance.now()
    const add = (part: { text: string; startMs: number; endMs: number; words?: HeardWord[] }) => {
        segments.push({ ...part, startMs: part.startMs + fromMs, endMs: part.endMs + fromMs, tookMs: Math.round(performance.now() - last) })
        last = performance.now()
        if (segments.length % 10 === 0) console.error(`${Math.round(segments[segments.length - 1].endMs / 1000)}s transcribed`)
    }
    await replayAudioFile({
        file: audio,
        fromMs,
        toMs,
        modelDir: models,
        engine: engine as "whisper" | "parakeet",
        language: option("--language") || "en",
        onWindow: ({ words, startMs, endMs }) => add({ text: words.map((word) => word.text).join(" "), startMs, endMs, words: words.map((word) => ({ ...word, atMs: word.atMs + fromMs })) }),
        onSegment: ({ text, startMs = 0, endMs = 0 }) => {
            if (engine === "whisper") add({ text, startMs, endMs })
        }
    })
    mkdirSync(dirname(cache), { recursive: true })
    writeFileSync(cache, segments.map((segment) => JSON.stringify(segment)).join("\n") + "\n")
    return segments
}

async function main() {
    const log = resolve(option("--log")),
        config = resolve(option("--config"))
    const rows = readLog(log)
    const timeline = operatorTimeline(rows, option("--output-id") || "default")
    const projectId = option("--project") || rows.find((row) => row.type === "lyric_snapshot" && row.data.content.projectId)?.data.content.projectId
    const project = readJson(join(config, "projects.json")).projects[projectId]
    const planned = (project?.shows || []).map((entry: any) => entry.id)
    const documents = loadLibrary(config, rows[0].utcMs)

    let segments: Segment[]
    if (option("--audio")) {
        const audio = resolve(option("--audio"))
        const started = rows.find((row) => (row.type === "obs_record_event" && /STARTED$/.test(row.data.outputState) && stem(row.data.outputPath || "") === stem(audio)) || (row.type === "audio_file_start" && stem(row.data.file) === stem(audio)))
        if (!started) throw new Error("The log has no recording start for this audio file")
        const from = Number(option("--from") || 0) * 1000,
            to = Number(option("--to") || 0) * 1000
        const cache = option("--transcript") || join(dirname(audio), "transcripts", `${basename(audio)}.${engine === "whisper" ? "" : `${engine}.`}${from}-${to}.jsonl`)
        segments = (await transcribe(audio, resolve(option("--models")), cache, from, to)).map((s) => ({ ...s, seenUtc: started.utcMs + s.endMs + LATENCY_MS }))
    } else segments = rows.filter((row) => row.type === "transcript_segment").map((row) => ({ text: row.data.text, startMs: row.data.startMs, endMs: row.data.endMs, seenUtc: row.utcMs }))
    if (!segments.length) throw new Error("No transcript: pass --audio and --models")

    // Rehearsal is in the log too; a clock window keeps it out of the score.
    const at = (time: string) => Date.parse(`${new Date(rows[0].utcMs + 8 * 3600000).toISOString().slice(0, 10)}T${time}:00+08:00`)
    if (option("--after")) segments = segments.filter((segment) => segment.seenUtc >= at(option("--after")))
    if (option("--before")) segments = segments.filter((segment) => segment.seenUtc <= at(option("--before")))

    const hints = option("--audio") ? replayHints(segments, timeline, loadShowFiles(option("--shows"))) : loggedHints(rows)
    // Overlapping windows say the same words again; the song matcher takes one every twelve seconds, as in the app.
    let advised = -Infinity
    segments = segments.filter((segment) => !segment.words || (segment.endMs - advised >= 11500 && ((advised = segment.endMs), true)))

    // Blind: hide the operator's screen, to prove the detector still finds songs by ear.
    const blind = args.includes("--blind")
    const advisor = new SongAdvisor(documents, args.includes("--unplanned") ? [] : planned)
    const start = segments[0].seenUtc,
        end = segments[segments.length - 1].seenUtc
    let position = 0
    let live: Shown | null = null
    let predictedIndex = 0
    const suggestions: { utc: number; id: string; title: string; verdict: string }[] = []
    const predictions: { utc: number; id: string; index: number }[] = []
    const reasons: Record<string, number> = {}

    const byId = new Map(documents.map((doc) => [doc.id, doc]))
    const follow = (until: number) => {
        while (position < timeline.length && timeline[position].utc <= until) {
            const { shown, utc } = timeline[position++]
            // The slide is left to the prediction once the song is on, so this measures an unattended run.
            if (shown?.id !== live?.id) {
                predictedIndex = shown?.index || 0
                if (!blind) advisor.setLive(shown ? { id: shown.id, index: predictedIndex, slides: shown.slides } : null)
                if (shown) predictions.push({ utc, id: shown.id, index: predictedIndex })
            }
            live = shown
        }
    }
    for (const segment of segments) {
        follow(segment.seenUtc)
        const current = live as Shown | null
        const advice = advisor.receive(segment, args.includes("--no-lead") ? 0 : 12000 / 2 + 3000)
        reasons[advice.reason] = (reasons[advice.reason] || 0) + 1
        if (advice.suggestion) {
            const { id, title } = advice.suggestion
            const next = timeline.find((entry) => entry.utc > segment.seenUtc && entry.utc < segment.seenUtc + 90000 && entry.shown && entry.shown.id !== current?.id)
            const isSame = (shown?: Shown | null) => !!shown && (shown.id === id || sameLyrics({ id, title, text: byId.get(id)!.text }, { id: "", title: "", text: byId.get(shown.id)?.text || "" }))
            suggestions.push({ utc: segment.seenUtc, id, title, verdict: isSame(next?.shown) || (blind && isSame(current)) ? "HELPFUL" : "UNWANTED" })
        }
        if (!blind && current && advice.predicted?.showId === current.id && advice.predicted.slideIndex !== null && advice.predicted.slideIndex !== predictedIndex) {
            predictedIndex = advice.predicted.slideIndex
            advisor.setLive({ id: current.id, index: predictedIndex, slides: current.slides })
            predictions.push({ utc: segment.seenUtc, id: current.id, index: predictedIndex })
        }
        if (args.includes("--verbose")) console.log(clock(segment.seenUtc), advice.reason.padEnd(18), `${current ? `${current.title} ${current.index}→${predictedIndex}` : "-"}`.padEnd(34), advice.top ? `${advice.top.score.toFixed(2)}/${advice.top.evidence.toFixed(0)} ${advice.top.title}`.padEnd(40) : "".padEnd(40), segment.text.slice(0, 70))
    }

    // Second by second: does the predicted slide carry the same words as the operator's?
    let songSeconds = 0,
        agreed = 0,
        firstSlideOnly = 0
    let o = 0,
        p = 0
    const first = new Map<number, string>()
    for (let utc = start; utc < end; utc += 1000) {
        while (o + 1 < timeline.length && timeline[o + 1].utc <= utc) o++
        while (p + 1 < predictions.length && predictions[p + 1].utc <= utc) p++
        const shown = timeline[o].utc <= utc ? timeline[o].shown : null
        if (!shown || predictions[p]?.id !== shown.id) continue
        songSeconds++
        const text = (index: number) => plain(shown.slides.find((slide) => slide.index === index)?.text || "")
        if (text(predictions[p].index) === plain(shown.text)) agreed++
        let begin = o
        while (begin > 0 && timeline[begin - 1].shown?.id === shown.id) begin--
        if (!first.has(begin)) first.set(begin, plain(timeline[begin].shown!.text))
        if (first.get(begin) === plain(shown.text)) firstSlideOnly++
    }
    // Skip previews and corrections: only slides the operator left up count as a decision.
    const lags: number[] = []
    let changes = 0
    timeline.forEach((entry, i) => {
        const until = timeline[i + 1]?.utc ?? end
        const shown = entry.shown
        if (!shown || i === 0 || timeline[i - 1].shown?.id !== shown.id || until - entry.utc < 6000 || entry.utc < start || entry.utc > end) return
        changes++
        const same = (index: number) => plain(shown.slides.find((slide) => slide.index === index)?.text || "") === plain(shown.text)
        const hit = predictions.filter((x) => x.id === shown.id && same(x.index) && x.utc > entry.utc - 12000 && x.utc < until).sort((a, b) => Math.abs(a.utc - entry.utc) - Math.abs(b.utc - entry.utc))[0]
        if (hit) lags.push((hit.utc - entry.utc) / 1000)
    })
    lags.sort((a, b) => a - b)
    const scripture = compareScripture(rows, option("--output-id") || "default", start, end)
    const { list: hintList, ...slideHints } = compareHints(hints, timeline, start, end)
    const percent = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : null)
    const report = {
        project: project?.name,
        minutes: Math.round((end - start) / 60000),
        librarySongs: advisor.size,
        plannedSongs: planned.filter((id: string) => documents.some((doc) => doc.id === id)).length,
        suggestions: { shown: suggestions.length, helpful: suggestions.filter((s) => s.verdict === "HELPFUL").length, unwanted: suggestions.filter((s) => s.verdict !== "HELPFUL").length },
        slides: { songMinutes: Math.round(songSeconds / 60), sameWordsAsOperatorPercent: percent(agreed, songSeconds), ifNeverAdvancedPercent: percent(firstSlideOnly, songSeconds), operatorChanges: changes, followed: lags.length, medianLagSeconds: lags[Math.floor(lags.length / 2)] ?? null, slowestTenthSeconds: lags[Math.floor(lags.length * 0.9)] ?? null },
        slideHints,
        scripture: { suggested: scripture.popups.length, shownByOperator: scripture.popups.filter((popup) => popup.shownByOperator).length, operatorPassages: scripture.passages.length, detected: scripture.passages.filter((passage) => passage.detected).length },
        reasons
    }
    for (const s of suggestions) console.log(clock(s.utc), s.verdict, s.title)
    for (const h of hintList) if (!h.followed || h.otherLayout) console.log(clock(h.from), h.otherLayout ? "OTHER LAYOUT" : "NOT FOLLOWED", h.text.slice(0, 60))
    for (const s of scripture.popups) console.log(clock(s.utc), s.shownByOperator ? "HELPFUL" : "UNWANTED", s.text, `(${s.kind})`)
    for (const s of scripture.passages) if (!s.detected) console.log(clock(s.utc), "MISSED", s.text)
    console.log(JSON.stringify(report, null, 2))
    if (option("--report")) writeFileSync(resolve(option("--report")), JSON.stringify({ log: basename(log), ...report, suggestionList: suggestions, hintList, scriptureList: scripture }, null, 2))
}
main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
