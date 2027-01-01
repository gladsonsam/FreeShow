// Runs the speech models made with NVIDIA's NeMo, such as Parakeet and Koyal. On Intel graphics that
// takes a fraction of the time the processor needs, which is what lets a spoken Bible reference appear
// as it is said. What differs between the models is read from their files.
import fs from "node:fs"
import path from "node:path"
import type { SpeechFiles } from "../../setup/models/languageModels"
import { loadOpenvino } from "../../setup/openvino"
import { melFeatures } from "./melFeatures"
import { openNetwork } from "./network"

const FRAMES_PER_SECOND = 100
const DURATIONS = 5 // how many frames to move on: 0 to 4
const MOST_PER_FRAME = 10

export type Recognized = { tokens: string[]; timestamps: number[] }
export type WindowRecognizer = {
    recognize(samples: Float32Array): Promise<Recognized>
}

export class NemoRecognizer implements WindowRecognizer {
    private encode!: () => any
    private join: (() => any) | null = null
    private bands = 0
    private size = 0 // of what the encoder makes of a frame
    private data = new Float32Array(0)
    private length = new BigInt64Array(1)
    private frame = new Float32Array(0)
    private last = new Int32Array(1)
    private one = Int32Array.from([1])
    private states: Float32Array[] = []
    private tokens: string[] = []
    constructor(
        private seconds: number,
        private device: "GPU" | "CPU" = "GPU"
    ) {}

    /** The graphics of an Intel processor if there are any, otherwise the processor. */
    static device(runtimeDir?: string): "GPU" | "CPU" {
        const { Core } = loadOpenvino(runtimeDir)
        return new Core().getAvailableDevices().some((device: string) => device.startsWith("GPU")) ? "GPU" : "CPU"
    }

    async load(modelDir: string, runtimeDir: string | undefined, files: SpeechFiles, threads = 0) {
        const file = (name: string) => path.join(modelDir, name)
        for (const line of fs.readFileSync(file("vocab.txt"), "utf8").split("\n")) {
            const at = line.lastIndexOf(" ")
            if (at > 0) this.tokens[Number(line.slice(at + 1))] = line.slice(0, at)
        }
        const { runtime } = files
        const encoder = await openNetwork(file(files.encoder), { runtime, runtimeDir, device: this.device, threads })
        const frames = this.seconds * FRAMES_PER_SECOND
        this.bands = encoder.size("audio_signal", 1)
        this.data = new Float32Array(this.bands * frames)
        if (files.decoder) this.size = encoder.size("outputs", 1)
        this.encode = await encoder.prepare({
            audio_signal: { shape: [1, this.bands, frames], values: this.data },
            length: { shape: [1], values: this.length }
        })
        if (!files.decoder) return

        const joiner = await openNetwork(file(files.decoder), { runtime, runtimeDir, threads: 1, small: true })
        const state = [joiner.size("input_states_1", 0), 1, joiner.size("input_states_1", 2)]
        this.frame = new Float32Array(this.size)
        this.states = [0, 1].map(() => new Float32Array(state[0] * state[2]))
        this.join = await joiner.prepare({
            encoder_outputs: { shape: [1, this.size, 1], values: this.frame },
            targets: { shape: [1, 1], values: this.last },
            target_length: { shape: [1], values: this.one },
            input_states_1: { shape: state, values: this.states[0] },
            input_states_2: { shape: state, values: this.states[1] }
        })
    }

    async recognize(samples: Float32Array): Promise<Recognized> {
        const room = this.seconds * FRAMES_PER_SECOND
        const { data, frames } = melFeatures(samples, room, this.bands)
        this.data.set(data)
        this.length[0] = BigInt(frames)
        const result = await this.encode()
        if (!this.join) return this.letters(result.logprobs.data, frames / room)
        return this.search(result.outputs.data, frames / room, this.join)
    }

    // The likeliest letter of each step; one that lasts is said once.
    private letters(scores: Float32Array, filled: number): Recognized {
        const blank = this.tokens.length - 1
        const steps = scores.length / this.tokens.length
        const tokens: string[] = []
        const timestamps: number[] = []
        let before = blank
        for (let step = 0; step < Math.ceil(steps * filled); step++) {
            const token = best(scores, step * this.tokens.length, (step + 1) * this.tokens.length)
            if (token !== blank && token !== before) this.add(tokens, timestamps, token, step, steps)
            before = token
        }
        return { tokens, timestamps }
    }

    // Greedy: the likeliest piece of a word at each step, and how far to move on after it.
    private async search(encoded: Float32Array, filled: number, join: () => any): Promise<Recognized> {
        const steps = encoded.length / this.size
        const blank = this.tokens.length - 1
        const tokens: string[] = []
        const timestamps: number[] = []
        this.last[0] = blank
        for (const state of this.states) state.fill(0)
        let said = 0
        for (let step = 0; step < Math.ceil(steps * filled);) {
            for (let i = 0; i < this.size; i++) this.frame[i] = encoded[i * steps + step]
            const result = await join()
            const scores: Float32Array = result.outputs.data
            const token = best(scores, 0, blank + 1)
            let move = best(scores, blank + 1, blank + 1 + DURATIONS)
            if (token !== blank) {
                this.add(tokens, timestamps, token, step, steps)
                this.last[0] = token
                this.states[0].set(result.output_states_1.data)
                this.states[1].set(result.output_states_2.data)
                said++
            }
            if (!move && (token === blank || said >= MOST_PER_FRAME)) move = 1
            if (move) said = 0
            step += move
        }
        return { tokens, timestamps }
    }
    private add(tokens: string[], timestamps: number[], token: number, step: number, steps: number) {
        tokens.push(this.tokens[token].replace("▁", " "))
        timestamps.push((step * this.seconds) / steps)
    }
}

function best(values: Float32Array, from: number, to: number) {
    let at = from
    for (let i = from + 1; i < to; i++) if (values[i] > values[at]) at = i
    return at - from
}
