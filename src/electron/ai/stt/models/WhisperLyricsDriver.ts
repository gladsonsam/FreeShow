// Fixed-window local recognizer for singing. Uses the same native runtime as Nemotron.
import { cpus } from "node:os"
import path from "node:path"
import { loadSherpa } from "../../setup/sherpa-onnx"
import type { DriverCallbacks, TranscriptionDriver } from "../sttHelper"
import { int16ToFloat32 } from "./NemotronDriver"
// Two threads only just keep up on a power-saving mini PC, and then speech is skipped.
// More than four barely helps: writing the words, not hearing them, is the slow part.
const THREADS = Math.min(4, Math.max(2, Math.floor(cpus().length / 4)))
export class WhisperLyricsDriver implements TranscriptionDriver {
    private recognizer: any
    private pending = new Float32Array(0)
    private totalSamples = 0
    private stopped = false
    private lastDecodeSample = 0
    constructor(private options: DriverCallbacks & { modelDir: string; language?: string; runtimeDir?: string; sherpa?: any }) {}
    async start() {
        const sherpa = this.options.sherpa || loadSherpa(this.options.runtimeDir)
        this.recognizer = new sherpa.OfflineRecognizer({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { whisper: { encoder: path.join(this.options.modelDir, "medium-encoder.int8.onnx"), decoder: path.join(this.options.modelDir, "medium-decoder.int8.onnx"), language: this.options.language || "en", task: "transcribe", tailPaddings: 300 }, tokens: path.join(this.options.modelDir, "medium-tokens.txt"), numThreads: THREADS, provider: "cpu" }, decodingMethod: "greedy_search" })
    }
    skipAudio(samples: number) {
        if (samples <= 0 || this.stopped) return
        this.pending = new Float32Array(0)
        this.totalSamples += samples
        this.lastDecodeSample = this.totalSamples
    }
    pushAudio(buffer: Uint8Array) {
        if (this.stopped) return
        const samples = int16ToFloat32(buffer)
        const next = new Float32Array(this.pending.length + samples.length)
        next.set(this.pending)
        next.set(samples, this.pending.length)
        this.pending = next
        this.totalSamples += samples.length
        if (this.pending.length >= 12 * 16000) this.decode()
    }
    private decode() {
        if (this.pending.length < 1600 || !this.recognizer) {
            this.pending = new Float32Array(0)
            return
        }
        const audio = this.pending
        this.pending = new Float32Array(0)
        const startMs = this.lastDecodeSample / 16
        this.lastDecodeSample = this.totalSamples
        let square = 0
        for (const value of audio) square += value * value
        // Only skip numerical silence; music and quiet singing still reach the model.
        if (Math.sqrt(square / audio.length) < 0.00001) return
        const stream = this.recognizer.createStream()
        stream.setOption("max_tokens_per_second", "4")
        stream.acceptWaveform({ sampleRate: 16000, samples: audio })
        this.recognizer.decode(stream)
        const text = (this.recognizer.getResult(stream).text || "").trim()
        this.options.onSegment({ text, startMs, endMs: this.totalSamples / 16, language: this.options.language || "en", utteranceEnd: true })
    }
    async stop() {
        if (this.stopped) return
        this.stopped = true
        this.decode()
        this.recognizer = null
    }
}
