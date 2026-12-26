// Listens in overlapping windows: every few seconds the last twelve are decoded again, so
// each word is heard with sound on both sides of it. That needs a model much faster than
// real time, and is what makes following a song slide by slide possible.
import { cpus } from "node:os"
import path from "node:path"
import { loadSherpa } from "../../setup/sherpa-onnx"
import type { DriverCallbacks, HeardWindow, HeardWord, TranscriptionDriver } from "../sttHelper"
import { int16ToFloat32 } from "./NemotronDriver"

const RATE = 16000
const WINDOW = 12 * RATE
const HOP = 3 * RATE
const SETTLE_MS = 3000 // the newest words can still change
const SEGMENT_MS = 6000
const THREADS = Math.min(4, Math.max(2, Math.floor(cpus().length / 4)))

// Tokens are word pieces; a leading space starts a new word.
export function tokenWords(tokens: string[], timestamps: number[], startMs: number): HeardWord[] {
    const words: HeardWord[] = []
    tokens.forEach((token, i) => {
        const atMs = Math.round(startMs + (timestamps[i] || 0) * 1000)
        if (!words.length || /^[\s▁]/.test(token)) words.push({ text: token.replace(/^[\s▁]+/, ""), atMs })
        else Object.assign(words[words.length - 1], { text: words[words.length - 1].text + token, atMs })
    })
    return words.filter(({ text }) => text)
}

export class ParakeetDriver implements TranscriptionDriver {
    private recognizer: any
    private audio = new Float32Array(0) // never longer than one window
    private totalSamples = 0
    private sinceDecode = 0
    private easy = false
    private hop = HOP
    private settledMs = 0 // words before this were already sent as final
    private stopped = false
    constructor(private options: DriverCallbacks & { onWindow?: (window: HeardWindow) => void; modelDir: string; runtimeDir?: string; sherpa?: any }) {}

    async start() {
        const sherpa = this.options.sherpa || loadSherpa(this.options.runtimeDir)
        const file = (name: string) => path.join(this.options.modelDir, name)
        this.recognizer = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: file("encoder.int8.onnx"), decoder: file("decoder.int8.onnx"), joiner: file("joiner.int8.onnx") }, tokens: file("tokens.txt"), modelType: "nemo_transducer", numThreads: THREADS, provider: "cpu" }, decodingMethod: "greedy_search" })
    }
    // Every sound is then heard once, which is enough to find a song. The final text would miss words.
    easeOff(easy: boolean) {
        this.easy = easy
        this.hop = easy ? WINDOW : HOP
    }
    // Audio was lost, so what follows does not continue what came before.
    skipAudio(samples: number) {
        if (samples <= 0 || this.stopped) return
        this.decode(true)
        this.audio = new Float32Array(0)
        this.sinceDecode = 0
        this.totalSamples += samples
        this.settledMs = this.totalSamples / (RATE / 1000)
    }
    pushAudio(buffer: Uint8Array) {
        if (this.stopped) return
        const samples = int16ToFloat32(buffer)
        const next = new Float32Array(Math.min(WINDOW, this.audio.length + samples.length))
        const kept = this.audio.subarray(Math.max(0, this.audio.length + samples.length - next.length))
        next.set(kept)
        next.set(samples.subarray(Math.max(0, samples.length - next.length)), kept.length)
        this.audio = next
        this.totalSamples += samples.length
        this.sinceDecode += samples.length
        if (this.sinceDecode >= this.hop) this.decode()
    }
    async stop() {
        if (this.stopped) return
        this.decode(true)
        this.stopped = true
        this.recognizer = null
    }

    private decode(last = false) {
        if (!this.recognizer || !this.sinceDecode) return
        this.sinceDecode = 0
        const endMs = this.totalSamples / (RATE / 1000)
        const startMs = endMs - this.audio.length / (RATE / 1000)
        const words = this.isSilent() ? [] : this.recognize(startMs)
        this.options.onWindow?.({ words, startMs, endMs })

        const settled = last ? endMs : endMs - SETTLE_MS
        if (!last && settled - this.settledMs < SEGMENT_MS) return this.reportRest(words)
        const text = words
            .filter(({ atMs }) => atMs >= this.settledMs && (last || atMs < settled))
            .map((word) => word.text)
            .join(" ")
        if (text) this.options.onSegment({ text, startMs: this.settledMs, endMs: settled, language: "en", utteranceEnd: true })
        this.settledMs = settled
        this.reportRest(last ? [] : words)
    }
    // What was heard after the last final text, so nothing has to wait for it.
    private reportRest(words: HeardWord[]) {
        const rest = words.filter(({ atMs }) => atMs >= this.settledMs)
        this.options.onInterim?.(rest.map(({ text }) => text).join(" "))
    }
    private recognize(startMs: number) {
        const began = performance.now()
        const stream = this.recognizer.createStream()
        stream.acceptWaveform({ sampleRate: RATE, samples: this.audio })
        this.recognizer.decode(stream)
        const { tokens = [], timestamps = [] } = this.recognizer.getResult(stream)
        // On a slow or busy computer listen less often rather than fall behind.
        const took = ((performance.now() - began) / 1000) * RATE
        if (!this.easy) this.hop = Math.min(WINDOW - (SETTLE_MS / 1000) * RATE, Math.max(HOP, Math.round((this.hop + took * 1.5) / 2)))
        return tokenWords(tokens, timestamps, startMs)
    }
    private isSilent() {
        let square = 0
        for (const value of this.audio) square += value * value
        return Math.sqrt(square / this.audio.length) < 0.00001
    }
}
