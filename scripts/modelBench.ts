// Runs several speech models over the same recorded services and scores them on what the app
// needs from them. See scripts/modelBench.md.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { cpus, loadavg } from "node:os"
import { dirname, join, resolve } from "node:path"
import { getSherpaWorkerEnv, loadSherpa } from "../src/electron/ai/setup/sherpa-onnx"
import { ParakeetDriver } from "../src/electron/ai/stt/models/ParakeetDriver"
import type { HeardWindow, HeardWord } from "../src/electron/ai/stt/sttHelper"
import { lyricWords } from "../src/frontend/audio/lyrics/songRecognition"

interface Model {
    name: string
    dir: string
    streaming?: boolean
}
interface Clip {
    name: string
    audio: string
    log: string
    config: string
    shows?: string
    from: number // seconds into the recording
    to: number
    reading?: { from: number; to: number; text: string } // a passage read aloud, and a file with its words
}
interface Bench {
    runtime: string
    out: string
    models: Model[]
    clips: Clip[]
}

const args = process.argv.slice(2)
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : "")
const benchFile = resolve(option("--bench"))
const bench: Bench = JSON.parse(readFileSync(benchFile, "utf8"))
const local = (path: string) => resolve(dirname(benchFile), path)
const THREADS = Number(option("--threads")) || 0 // 0: what the app would use
const RATE = 16000
const SHOWN_AFTER_MS = 300 // from a finished decode to the mark on screen

const audioFile = (clip: Clip) => join(local(bench.out), "audio", `${clip.name}.s16`)
const transcriptFile = (model: Model, clip: Clip) => join(local(bench.out), model.name, `${clip.name}.jsonl`)
const resultFile = (model: Model, what: string) => join(local(bench.out), model.name, `${what}.result.json`)
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const percentile = (values: number[], share: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"))
const write = (path: string, value: string) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, value)
}

// Which kind of model a folder holds shows from the files in it.
function modelConfig(dir: string) {
    const files = readdirSync(dir)
    const find = (pattern: RegExp) => {
        const matches = files.filter((name) => pattern.test(name)).sort((a, b) => Number(/int[248]/.test(b)) - Number(/int[248]/.test(a)))
        return matches[0] ? join(dir, matches[0]) : ""
    }
    const encoder = find(/encoder.*\.(onnx|ort)$/),
        decoder = find(/decoder.*\.(onnx|ort)$/),
        joiner = find(/joiner.*\.onnx$/)
    const tokens = find(/tokens\.txt$/)
    if (joiner) return { transducer: { encoder, decoder, joiner }, tokens, modelType: "nemo_transducer" }
    if (find(/^cohere/)) return { cohereTranscribe: { encoder, decoder }, tokens }
    if (find(/conv_frontend/)) return { qwen3Asr: { convFrontend: find(/conv_frontend/), encoder, decoder, tokenizer: join(dir, "tokenizer"), maxNewTokens: 128 }, tokens: "" }
    if (find(/decoder_model_merged/)) return { moonshine: { encoder, mergedDecoder: decoder }, tokens }
    return { whisper: { encoder, decoder, language: "en", task: "transcribe" }, tokens }
}

// The app's own listening loop runs unchanged; this only swaps the model under it and times it.
function swapModel(sherpa: any, dir: string, decodes: number[]) {
    const config = modelConfig(dir)
    const cohere = "cohereTranscribe" in config
    return {
        OfflineRecognizer: class {
            private recognizer: any
            private seconds = 0
            constructor(original: any) {
                this.recognizer = new sherpa.OfflineRecognizer({ ...original, modelConfig: { ...config, numThreads: THREADS || original.modelConfig.numThreads, provider: "cpu" } })
            }
            createStream() {
                const stream = this.recognizer.createStream()
                if (cohere) stream.setOption("language", "en")
                const accept = stream.acceptWaveform.bind(stream)
                stream.acceptWaveform = (audio: any) => {
                    this.seconds = audio.samples.length / audio.sampleRate
                    accept(audio)
                }
                return stream
            }
            decode(stream: any) {
                const began = performance.now()
                this.recognizer.decode(stream)
                decodes.push(performance.now() - began)
            }
            getResult(stream: any) {
                const result = this.recognizer.getResult(stream)
                if (result.timestamps?.length && result.timestamps.length === result.tokens?.length) return result
                // Some models don't say when a word was sung: assume an even pace.
                const words = (result.text || "").split(/\s+/).filter(Boolean)
                return { tokens: words.map((word: string) => ` ${word}`), timestamps: words.map((_: string, i: number) => ((i + 0.5) / words.length) * this.seconds) }
            }
        }
    }
}

// Hears each word once, as it arrives, instead of listening to the same seconds again.
class StreamingDriver {
    private recognizer: any
    private stream: any
    private samples = 0
    private emitted = 0
    constructor(
        private sherpa: any,
        private dir: string,
        private decodes: number[],
        private onWindow: (window: HeardWindow) => void
    ) {}
    async start() {
        const { transducer, tokens } = modelConfig(this.dir) as any
        this.recognizer = new this.sherpa.OnlineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 128 }, modelConfig: { transducer, tokens, numThreads: THREADS || 2, provider: "cpu" }, decodingMethod: "greedy_search", enableEndpoint: false })
        this.stream = this.recognizer.createStream()
    }
    pushAudio(buffer: Uint8Array) {
        const samples = toFloat(buffer)
        this.stream.acceptWaveform({ sampleRate: RATE, samples })
        this.samples += samples.length
        const began = performance.now()
        let ready = false
        while (this.recognizer.isReady(this.stream)) {
            this.recognizer.decode(this.stream)
            ready = true
        }
        if (!ready) return
        this.decodes.push(performance.now() - began)
        const endMs = this.samples / (RATE / 1000)
        if (endMs - this.emitted < 1000) return
        this.emitted = endMs
        const { tokens = [], timestamps = [] } = this.recognizer.getResult(this.stream)
        const startMs = Math.max(0, endMs - 12000)
        const words: HeardWord[] = []
        tokens.forEach((token: string, i: number) => {
            const atMs = Math.round(timestamps[i] * 1000)
            if (!words.length || /^[\s▁]/.test(token)) words.push({ text: token.replace(/^[\s▁]+/, ""), atMs })
            else Object.assign(words[words.length - 1], { text: words[words.length - 1].text + token, atMs })
        })
        this.onWindow({ words: words.filter(({ text, atMs }) => text && atMs >= startMs), startMs, endMs })
    }
    async stop() {}
}
function toFloat(buffer: Uint8Array) {
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    return Float32Array.from({ length: buffer.byteLength / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768)
}

// One process per model and clip, so memory and loading time belong to that model alone.
async function listen(model: Model, clip: Clip) {
    const dir = local(model.dir)
    const decodes: number[] = []
    const windows: string[] = []
    const fromMs = clip.from * 1000
    const onWindow = ({ words, startMs, endMs }: HeardWindow) => windows.push(JSON.stringify({ text: words.map((word) => word.text).join(" "), startMs: startMs + fromMs, endMs: endMs + fromMs, tookMs: Math.round(decodes[decodes.length - 1] || 0), words: words.map((word) => ({ ...word, atMs: word.atMs + fromMs })) }))
    const sherpa = loadSherpa(local(bench.runtime))
    const driver = model.streaming ? new StreamingDriver(sherpa, dir, decodes, onWindow) : new ParakeetDriver({ sherpa: swapModel(sherpa, dir, decodes), modelDir: dir, onWindow, onSegment: () => {}, onError: () => {} } as any)

    const began = performance.now()
    await driver.start()
    const loadMs = performance.now() - began

    const audio = readFileSync(audioFile(clip))
    const speedOnly = args.includes("--speed")
    // For speed alone a minute and a half from the middle says enough.
    const middle = Math.floor(audio.length / 2 / 3200) * 3200
    const part = speedOnly ? audio.subarray(middle, middle + 90 * RATE * 2) : audio
    for (let at = 0; at + 3200 <= part.length; at += 3200) driver.pushAudio(part.subarray(at, at + 3200))
    await driver.stop()

    // The first seconds hold less audio than a full window.
    const timed = decodes.slice(model.streaming ? 1 : 4)
    const audioMs = part.length / 32
    const result = { model: model.name, clip: clip.name, threads: THREADS || "app", loadMs: Math.round(loadMs), decodeMs: Math.round(median(timed)), slowestTenthMs: Math.round(percentile(timed, 0.9)), busyPercent: Math.round((100 * decodes.reduce((sum, ms) => sum + ms, 0)) / audioMs), peakMemoryMb: Math.round(process.resourceUsage().maxRSS / 1024), windows: windows.length, otherLoad: Number(loadavg()[1].toFixed(1)), cpu: cpus()[0].model }
    if (!speedOnly) write(transcriptFile(model, clip), windows.join("\n") + "\n")
    write(resultFile(model, speedOnly ? `speed-${THREADS || "app"}` : clip.name), JSON.stringify(result, null, 2))
}

// Mistakes per hundred words when the right words are known. What was said before and after
// the passage is free, so it doesn't matter exactly where it starts.
function wordErrors(truth: string[], heard: string[]) {
    let row = heard.map(() => 0)
    truth.forEach((word, i) => {
        let diagonal = i
        let left = i + 1
        row = row.map((above, j) => {
            const cost = Math.min(diagonal + Number(word !== heard[j]), above + 1, left + 1)
            diagonal = above
            return (left = cost)
        })
    })
    return Math.round((1000 * Math.min(truth.length, ...row)) / truth.length) / 10
}
// Overlapping windows, each word once: from the first window where it can no longer change.
function settledWords(transcript: string) {
    let settled = 0
    return readFileSync(transcript, "utf8")
        .trim()
        .split("\n")
        .flatMap((line) => {
            const { words, endMs } = JSON.parse(line) as { words: HeardWord[]; endMs: number }
            const from = settled
            settled = endMs - 3000
            return words.filter(({ atMs }) => atMs >= from && atMs < settled)
        })
}

function score(model: Model, clip: Clip) {
    const speed = read(resultFile(model, clip.name))
    const report = join(local(bench.out), model.name, `${clip.name}.report.json`)
    const latency = Math.round(speed.decodeMs * (Number(option("--slower")) || 1) + SHOWN_AFTER_MS)
    const run = spawnSync("npx", ["vite-node", "scripts/serviceReplay.ts", "--", "--engine", "parakeet", "--log", local(clip.log), "--config", local(clip.config), ...(clip.shows ? ["--shows", local(clip.shows)] : []), "--audio", local(clip.audio), "--transcript", transcriptFile(model, clip), "--latency", String(latency), "--report", report], { encoding: "utf8" })
    if (run.status) throw new Error(run.stderr)
    const { slideHints, lyrics, suggestions } = read(report)
    let readingErrorPercent: number | null = null
    if (clip.reading) {
        const { from, to, text } = clip.reading
        const heard = settledWords(transcriptFile(model, clip)).filter(({ atMs }) => atMs >= from * 1000 && atMs < to * 1000)
        readingErrorPercent = wordErrors(lyricWords(readFileSync(local(text), "utf8")), lyricWords(heard.map((word) => word.text).join(" ")))
    }
    return { ...speed, latency, ...lyrics, readingErrorPercent, changes: slideHints.changes, timed: slideHints.timed, wrongSeconds: slideHints.wrongSeconds, hintedInTime: slideHints.hintedInTime, medianLeadSeconds: slideHints.medianLeadSeconds, hints: slideHints.hints, followed: slideHints.followed, songsHelpful: suggestions.helpful, songsUnwanted: suggestions.unwanted }
}

function main() {
    const chosen = <T extends { name: string }>(list: T[], names: string) => (names ? list.filter(({ name }) => names.split(",").includes(name)) : list)
    const models = chosen(bench.models, option("--models"))
    const clips = chosen(bench.clips, option("--clips"))
    const speedOnly = args.includes("--speed")

    const rows: any[] = []
    for (const clip of speedOnly ? clips.slice(0, 1) : clips) {
        if (!existsSync(audioFile(clip))) {
            mkdirSync(dirname(audioFile(clip)), { recursive: true })
            const made = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", String(clip.from), "-t", String(clip.to - clip.from), "-i", local(clip.audio), "-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-f", "s16le", audioFile(clip)], { encoding: "utf8" })
            if (made.status) throw new Error(made.stderr)
        }
        for (const model of models) {
            const done = speedOnly ? resultFile(model, `speed-${THREADS || "app"}`) : transcriptFile(model, clip)
            if (!existsSync(done) || args.includes("--again")) {
                const run = spawnSync("npx", ["vite-node", "scripts/modelBench.ts", "--", ...args, "--listen", model.name, "--clip", clip.name], { encoding: "utf8", env: getSherpaWorkerEnv(local(bench.runtime)) })
                if (run.status || !existsSync(done)) {
                    console.error(model.name, "failed:", (run.stderr || run.signal || "").slice(-600))
                    continue
                }
            }
            const row = speedOnly ? read(done) : score(model, clip)
            rows.push(row)
            console.log(JSON.stringify(row))
        }
    }
    write(join(local(bench.out), speedOnly ? "speed.json" : "summary.json"), JSON.stringify(rows, null, 2))
    const columns = speedOnly ? ["model", "decodeMs", "slowestTenthMs", "busyPercent", "loadMs", "peakMemoryMb"] : ["model", "clip", "decodeMs", "busyPercent", "lyricWordsHeardPercent", "wrongWordsPercent", "readingErrorPercent", "changes", "timed", "wrongSeconds", "medianLeadSeconds", "hints", "followed", "songsUnwanted"]
    console.table(rows, columns)
}

if (option("--listen")) {
    void listen(
        bench.models.find(({ name }) => name === option("--listen"))!,
        bench.clips.find(({ name }) => name === option("--clip"))!
    ).catch((error) => {
        console.error(error)
        process.exitCode = 1
    })
} else main()
