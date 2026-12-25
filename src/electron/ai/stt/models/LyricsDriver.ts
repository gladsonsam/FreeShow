// Hears singing over a full band as letters. While a song is on screen it listens to the last
// eight seconds again and again and passes on how likely each letter was, so the lyrics can be
// followed without first turning the sound into words.
import fs from "node:fs"
import { cpus } from "node:os"
import path from "node:path"
import { loadOnnx } from "../../setup/onnxruntime"
import type { DriverCallbacks, HeardLetters, HeardWindow, TranscriptionDriver } from "../sttHelper"
import { lyricsFeatures } from "./lyricsFeatures"
import { int16ToFloat32 } from "./NemotronDriver"

const RATE = 16000
const WINDOW = 8 * RATE
const SHORTEST = 4 * RATE
const HOP = 2 * RATE
const THREADS = Math.min(6, Math.max(2, Math.floor(cpus().length / 3)))
export const COST_STEP = 0.05 // log likelihood per unit

// How much less likely each letter was than the best one in its frame.
export function letterCosts(logits: Float32Array, letters: number): Uint8Array {
    const costs = new Uint8Array(logits.length)
    for (let start = 0; start < logits.length; start += letters) {
        let best = -Infinity
        for (let i = start; i < start + letters; i++) if (logits[i] > best) best = logits[i]
        for (let i = start; i < start + letters; i++) costs[i] = Math.min(255, Math.round((best - logits[i]) / COST_STEP))
    }
    return costs
}

export class LyricsDriver implements TranscriptionDriver {
    private onnx: any
    private session: any
    private alphabet: string[] = []
    private audio = new Float32Array(WINDOW)
    private filled = 0
    private totalSamples = 0
    private sinceDecode = 0
    private arrivedAt = 0
    private following = false
    private running: Promise<void> | null = null
    private stopped = false
    constructor(private options: DriverCallbacks & { onWindow?: (window: HeardWindow) => void; modelDir: string; runtimeDir?: string; onnx?: any; threads?: number }) {}

    async start() {
        this.onnx = this.options.onnx || loadOnnx(this.options.runtimeDir)
        const vocabulary: Record<string, number> = JSON.parse(fs.readFileSync(path.join(this.options.modelDir, "vocab.json"), "utf8"))
        for (const [letter, id] of Object.entries(vocabulary)) this.alphabet[id] = letter
        this.session = await this.onnx.InferenceSession.create(path.join(this.options.modelDir, "aligner-int8.onnx"), { executionProviders: ["cpu"], intraOpNumThreads: this.options.threads || THREADS, interOpNumThreads: 1, logSeverityLevel: 3 })
    }
    // Only worth the work while there are lyrics to compare with.
    follow(following: boolean) {
        this.following = following
        this.next()
    }
    skipAudio(samples: number) {
        if (samples <= 0) return
        this.filled = 0
        this.sinceDecode = 0
        this.totalSamples += samples
    }
    pushAudio(buffer: Uint8Array) {
        if (this.stopped) return
        const samples = int16ToFloat32(buffer).subarray(-WINDOW)
        this.audio.copyWithin(0, samples.length)
        this.audio.set(samples, WINDOW - samples.length)
        this.filled = Math.min(WINDOW, this.filled + samples.length)
        this.totalSamples += samples.length
        this.sinceDecode += samples.length
        this.arrivedAt = performance.now()
        this.next()
    }
    async stop() {
        this.stopped = true
        await this.running
        this.session = null
    }
    /** Waits for the sound pushed so far, which a live session never has to do. */
    async settled() {
        await this.running
    }

    // A computer that needs longer than one hop simply listens again as soon as it is done.
    private next() {
        if (this.running || this.stopped || !this.following || !this.session || this.sinceDecode < HOP || this.filled < SHORTEST) return
        this.running = this.catchUp()
            .then(() => this.decode())
            .catch((error) => this.options.onError(String(error?.message || error)))
            .finally(() => {
                this.running = null
                this.next()
            })
    }
    // Nothing arrives while the model runs, so the sound of that time comes in all at once
    // afterwards. Take it first: listening to old sound again would put every answer behind.
    private async catchUp() {
        for (let i = 0; i < 25; i++) {
            const before = this.totalSamples
            await new Promise((resolve) => setTimeout(resolve, 20))
            if (this.totalSamples - before <= RATE / 5) return
        }
    }
    private async decode() {
        this.sinceDecode = 0
        const { arrivedAt, filled } = this
        const endMs = this.totalSamples / (RATE / 1000)
        const { data, frames } = lyricsFeatures(this.audio.slice(WINDOW - filled))
        const { Tensor } = this.onnx
        const result = await this.session.run({ features: new Tensor("float32", data, [1, frames, 160]), attention_mask: new Tensor("int64", new BigInt64Array(frames).fill(BigInt(1)), [1, frames]) })
        const output: any = Object.values(result)[0]
        const letters: HeardLetters = { alphabet: this.alphabet, costs: letterCosts(output.data, output.dims[2]) }
        this.options.onWindow?.({ words: [], letters, startMs: endMs - filled / (RATE / 1000), endMs, latencyMs: Math.round(performance.now() - arrivedAt) })
    }
}
