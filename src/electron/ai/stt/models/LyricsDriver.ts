// Hears singing over a full band as letters. While a song is on screen it listens to the last
// eight seconds again and again and passes on how likely each letter was, so the lyrics can be
// followed without first turning the sound into words.
import fs from "node:fs"
import { cpus, totalmem } from "node:os"
import path from "node:path"
import { loadOpenvino } from "../../setup/openvino"
import type { DriverCallbacks, HeardLetters, HeardWindow, TranscriptionDriver } from "../sttHelper"
import { lyricsFeatures } from "./lyricsFeatures"
import { int16ToFloat32 } from "./NemotronDriver"
import { pointwiseAsProducts } from "./pointwise"

const RATE = 16000
const WINDOW = 8 * RATE
const SHORTEST = 4 * RATE
const HOP = 2 * RATE
const FRAMES = 399 // of a full window; the graphics only run a fixed size fast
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
    // The runtime reads all of these while JavaScript goes on, and does not keep them itself.
    private session: { core: any; compiled: any; request: any } | null = null
    private features = new Float32Array(FRAMES * 160)
    private mask = new BigInt64Array(FRAMES)
    private inputs: any
    private alphabet: string[] = []
    private audio = new Float32Array(WINDOW)
    private filled = 0
    private totalSamples = 0
    private sinceDecode = 0
    private arrivedAt = 0
    private following = false
    private running: Promise<void> | null = null
    private stopped = false
    constructor(private options: DriverCallbacks & { onWindow?: (window: HeardWindow) => void; modelDir: string; runtimeDir?: string; openvino?: any; threads?: number }) {}

    async start() {
        const { Core, Tensor } = this.options.openvino || loadOpenvino(this.options.runtimeDir)
        const vocabulary: Record<string, number> = JSON.parse(fs.readFileSync(path.join(this.options.modelDir, "vocab.json"), "utf8"))
        for (const [letter, id] of Object.entries(vocabulary)) this.alphabet[id] = letter
        const core = new Core()
        const model = await core.readModel(pointwiseAsProducts(fs.readFileSync(path.join(this.options.modelDir, "aligner-fp16.onnx"))))
        model.reshape({ features: [1, FRAMES, 160], attention_mask: [1, FRAMES] })
        const compiled = await this.compile(core, model)
        this.inputs = { features: new Tensor("f32", [1, FRAMES, 160], this.features), attention_mask: new Tensor("i64", [1, FRAMES], this.mask) }
        this.session = { core, compiled, request: compiled.createInferRequest() }
    }
    private async compile(core: any, model: any) {
        if (core.getAvailableDevices().some((device: string) => device.startsWith("GPU"))) {
            try {
                // the screens go first; preparing takes a minute, so it is kept for next time
                core.setProperty({ CACHE_DIR: path.join(this.options.modelDir, "cache") })
                return await core.compileModel(model, "GPU", { INFERENCE_PRECISION_HINT: "f16", MODEL_PRIORITY: "LOW" })
            } catch (error) {
                console.warn("Lyrics follower cannot use the graphics:", error)
            }
        }
        // without the graphics it takes more than six gigabytes
        if (totalmem() < 12e9) throw new Error("Following lyrics needs Intel graphics or more memory")
        return core.compileModel(model, "CPU", { PERFORMANCE_HINT: "LATENCY", INFERENCE_NUM_THREADS: this.options.threads || THREADS })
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
        this.features.fill(0).set(data)
        this.mask.fill(BigInt(0)).fill(BigInt(1), 0, frames)
        const result = await this.session!.request.inferAsync(this.inputs)
        const size = this.alphabet.length
        const letters: HeardLetters = { alphabet: this.alphabet, costs: letterCosts((Object.values(result)[0] as any).data.subarray(0, frames * size), size) }
        this.options.onWindow?.({ words: [], letters, startMs: endMs - filled / (RATE / 1000), endMs, latencyMs: Math.round(performance.now() - arrivedAt) })
    }
}
