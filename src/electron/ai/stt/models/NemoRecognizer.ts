// Runs the speech models made with NVIDIA's NeMo, such as Parakeet and Koyal, with OpenVINO. On Intel
// graphics that takes a fraction of the time the processor needs, which is what lets a spoken Bible
// reference appear as it is said. What differs between the models is read from their files.
import fs from "node:fs"
import path from "node:path"
import type { SpeechFiles } from "../../setup/models/languageModels"
import { loadOpenvino } from "../../setup/openvino"
import { melFeatures } from "./melFeatures"
import { pointwiseAsProducts } from "./pointwise"

const FRAMES_PER_SECOND = 100
const DURATIONS = 5 // how many frames to move on: 0 to 4
const MOST_PER_FRAME = 10

export type Recognized = { tokens: string[]; timestamps: number[] }
export type WindowRecognizer = {
    recognize(samples: Float32Array): Promise<Recognized>
}

const dimension = (port: any, axis: number): number => {
    const size = port.getPartialShape().getDimensions()[axis]
    return Number(typeof size === "object" ? size.getLength() : size)
}

export class NemoRecognizer implements WindowRecognizer {
    // The runtime reads the sound and the states straight from these while JavaScript goes on, and
    // does not keep them itself.
    readonly kept: any[] = []
    private encoder: any
    private joiner: any
    private sound: any
    private step: any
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
        private device = "GPU"
    ) {}

    /** The graphics of an Intel processor if there are any, otherwise the processor. */
    static device(runtimeDir?: string): "GPU" | "CPU" {
        const { Core } = loadOpenvino(runtimeDir)
        return new Core().getAvailableDevices().some((device: string) => device.startsWith("GPU")) ? "GPU" : "CPU"
    }

    async load(modelDir: string, runtimeDir: string | undefined, files: SpeechFiles, threads = 0) {
        const { Core, Tensor } = loadOpenvino(runtimeDir)
        const file = (name: string) => path.join(modelDir, name)
        for (const line of fs.readFileSync(file("vocab.txt"), "utf8").split("\n")) {
            const at = line.lastIndexOf(" ")
            if (at > 0) this.tokens[Number(line.slice(at + 1))] = line.slice(0, at)
        }
        const core = new Core()
        core.setProperty({ CACHE_DIR: file("cache") })
        const onGraphics = this.device === "GPU"
        const model = await core.readModel(onGraphics ? this.forGraphics(file(files.encoder)) : file(files.encoder))
        const frames = this.seconds * FRAMES_PER_SECOND
        this.bands = dimension(model.input("audio_signal"), 1)
        if (files.decoder) this.size = dimension(model.output("outputs"), 1)
        model.reshape({ audio_signal: [1, this.bands, frames], length: [1] })
        const encoder = await core.compileModel(
            model,
            this.device,
            onGraphics
                ? { INFERENCE_PRECISION_HINT: "f16", MODEL_PRIORITY: "LOW" }
                : {
                      PERFORMANCE_HINT: "LATENCY",
                      ...(threads && { INFERENCE_NUM_THREADS: threads })
                  }
        )
        this.encoder = encoder.createInferRequest()
        this.data = new Float32Array(this.bands * frames)
        this.sound = {
            audio_signal: new Tensor("f32", [1, this.bands, frames], this.data),
            length: new Tensor("i64", [1], this.length)
        }
        this.kept.push(core, encoder)
        if (!files.decoder) return

        const decoder = await core.readModel(file(files.decoder))
        const state = [dimension(decoder.input("input_states_1"), 0), 1, dimension(decoder.input("input_states_1"), 2)]
        const joiner = await core.compileModel(decoder, "CPU", {
            PERFORMANCE_HINT: "LATENCY",
            INFERENCE_NUM_THREADS: 1
        })
        this.joiner = joiner.createInferRequest()
        this.kept.push(joiner)
        this.frame = new Float32Array(this.size)
        this.states = [0, 1].map(() => new Float32Array(state[0] * state[2]))
        this.step = {
            encoder_outputs: new Tensor("f32", [1, this.size, 1], this.frame),
            targets: new Tensor("i32", [1, 1], this.last),
            target_length: new Tensor("i32", [1], this.one),
            input_states_1: new Tensor("f32", state, this.states[0]),
            input_states_2: new Tensor("f32", state, this.states[1])
        }
    }
    // A model with its weights in a file of their own has to be read from the folder they are in.
    private forGraphics(file: string): Buffer | string {
        const faster = pointwiseAsProducts(fs.readFileSync(file))
        if (!fs.existsSync(`${file}_data`)) return faster
        const copy = file.replace(/\.onnx$/, ".graphics.onnx")
        fs.writeFileSync(copy, faster)
        return copy
    }

    async recognize(samples: Float32Array): Promise<Recognized> {
        const room = this.seconds * FRAMES_PER_SECOND
        const { data, frames } = melFeatures(samples, room, this.bands)
        this.data.set(data)
        this.length[0] = BigInt(frames)
        const result = await this.encoder.inferAsync(this.sound)
        if (!this.joiner) return this.letters(result.logprobs.data, frames / room)
        return this.search(result.outputs.data, frames / room)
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
    private search(encoded: Float32Array, filled: number): Recognized {
        const steps = encoded.length / this.size
        const blank = this.tokens.length - 1
        const tokens: string[] = []
        const timestamps: number[] = []
        this.last[0] = blank
        for (const state of this.states) state.fill(0)
        let said = 0
        for (let step = 0; step < Math.ceil(steps * filled);) {
            for (let i = 0; i < this.size; i++) this.frame[i] = encoded[i * steps + step]
            const result = this.joiner.infer(this.step)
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
