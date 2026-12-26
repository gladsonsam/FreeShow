// Parakeet on Intel graphics. Twelve seconds take a fraction of a second there, against more than
// two on the processor, which is what lets a spoken Bible reference appear as it is said.
import fs from "node:fs"
import path from "node:path"
import { loadOpenvino } from "../../setup/openvino"
import { BANDS, parakeetFeatures } from "./parakeetFeatures"
import { pointwiseAsProducts } from "./pointwise"

const FRAME_SECONDS = 0.08 // of the encoder's output
const DURATIONS = 5 // how many frames to move on: 0 to 4
const MOST_PER_FRAME = 10
const SIZE = 1024
const STATE = [2, 1, 640]
const STATE_SIZE = 2 * 640

export class ParakeetGraphics {
    // The runtime reads the sound and the states straight from these while JavaScript goes on, and
    // does not keep them itself.
    readonly kept: any[] = []
    private encoder: any
    private joiner: any
    private sound = { audio_signal: null as any, length: null as any }
    private length = new BigInt64Array(1)
    private frame = new Float32Array(SIZE)
    private last = new Int32Array(1)
    private one = Int32Array.from([1])
    private states = [new Float32Array(STATE_SIZE), new Float32Array(STATE_SIZE)]
    private step: any
    private data: Float32Array
    private tokens: string[] = []
    constructor(
        private seconds: number,
        private device = "GPU"
    ) {
        this.data = new Float32Array(BANDS * seconds * 100)
    }

    static isAvailable(runtimeDir?: string) {
        const { Core } = loadOpenvino(runtimeDir)
        return new Core().getAvailableDevices().some((device: string) => device.startsWith("GPU"))
    }

    async load(modelDir: string, runtimeDir?: string) {
        const { Core, Tensor } = loadOpenvino(runtimeDir)
        for (const line of fs.readFileSync(path.join(modelDir, "vocab.txt"), "utf8").split("\n")) {
            const at = line.lastIndexOf(" ")
            if (at > 0) this.tokens[Number(line.slice(at + 1))] = line.slice(0, at)
        }
        const core = new Core()
        core.setProperty({ CACHE_DIR: path.join(modelDir, "cache") })
        const model = await core.readModel(pointwiseAsProducts(fs.readFileSync(path.join(modelDir, "encoder-model.fp16.onnx"))))
        model.reshape({ audio_signal: [1, BANDS, this.seconds * 100], length: [1] })
        const encoder = await core.compileModel(model, this.device, this.device === "GPU" ? { INFERENCE_PRECISION_HINT: "f16", MODEL_PRIORITY: "LOW" } : {})
        const joiner = await core.compileModel(path.join(modelDir, "decoder_joint-model.onnx"), "CPU", { PERFORMANCE_HINT: "LATENCY", INFERENCE_NUM_THREADS: 1 })
        this.encoder = encoder.createInferRequest()
        this.joiner = joiner.createInferRequest()
        this.kept.push(core, encoder, joiner)
        this.sound = { audio_signal: new Tensor("f32", [1, BANDS, this.seconds * 100], this.data), length: new Tensor("i64", [1], this.length) }
        this.step = {
            encoder_outputs: new Tensor("f32", [1, SIZE, 1], this.frame),
            targets: new Tensor("i32", [1, 1], this.last),
            target_length: new Tensor("i32", [1], this.one),
            input_states_1: new Tensor("f32", STATE, this.states[0]),
            input_states_2: new Tensor("f32", STATE, this.states[1])
        }
    }

    async recognize(samples: Float32Array): Promise<{ tokens: string[]; timestamps: number[] }> {
        const { data, frames } = parakeetFeatures(samples, this.seconds * 100)
        this.data.set(data)
        this.length[0] = BigInt(frames)
        const { outputs } = await this.encoder.inferAsync(this.sound)
        return this.search(outputs.data, Math.ceil(frames / 8))
    }

    // Greedy: the likeliest piece of a word at each step, and how far to move on after it.
    private search(encoded: Float32Array, end: number) {
        const steps = encoded.length / SIZE
        const blank = this.tokens.length - 1
        const tokens: string[] = []
        const timestamps: number[] = []
        this.last[0] = blank
        for (const state of this.states) state.fill(0)
        let said = 0
        for (let step = 0; step < Math.min(end, steps);) {
            for (let i = 0; i < SIZE; i++) this.frame[i] = encoded[i * steps + step]
            const result = this.joiner.infer(this.step)
            const scores: Float32Array = result.outputs.data
            const token = best(scores, 0, blank + 1)
            let move = best(scores, blank + 1, blank + 1 + DURATIONS)
            if (token !== blank) {
                tokens.push(this.tokens[token].replace("▁", " "))
                timestamps.push(step * FRAME_SECONDS)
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
}

function best(values: Float32Array, from: number, to: number) {
    let at = from
    for (let i = from + 1; i < to; i++) if (values[i] > values[at]) at = i
    return at - from
}
