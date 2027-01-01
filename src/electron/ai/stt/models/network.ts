// Opens a neural network with the runtime that suits this computer: OpenVINO, which can use the
// graphics of an Intel processor, or ONNX Runtime, which runs on the processor of any other.
import fs from "node:fs"
import path from "node:path"
import type { SpeechRuntime } from "../../setup/models/pinnedModel"
import { loadOnnxruntime } from "../../setup/onnxruntime"
import { loadOpenvino } from "../../setup/openvino"
import { pointwiseAsProducts } from "./pointwise"

type Values = Float32Array | Int32Array | BigInt64Array
/** What goes in: it is read from these same arrays at every run. */
export type Feed = Record<string, { shape: number[]; values: Values }>
type Results = Record<string, { data: Float32Array }>

export interface Network {
    /** How large an input or output is along one axis. */
    size(port: string, axis: number): number
    prepare(feed: Feed): Promise<() => Results | Promise<Results>>
}
export interface NetworkOptions {
    runtime: SpeechRuntime
    runtimeDir?: string
    device?: "GPU" | "CPU"
    threads?: number
    /** small and run many times in a row, so that waiting for it in the background takes longer */
    small?: boolean
}

// The runtimes read the input straight from memory while JavaScript goes on, and do not keep it
// themselves: what is collected or freed before the end crashes them.
const kept: any[] = []

export const openNetwork = (file: string, options: NetworkOptions): Promise<Network> => (options.runtime === "openvino" ? withOpenvino : withOnnxruntime)(file, options)

async function withOpenvino(file: string, { runtimeDir, device = "CPU", threads, small }: NetworkOptions): Promise<Network> {
    const { Core, Tensor } = loadOpenvino(runtimeDir)
    const core = new Core()
    core.setProperty({ CACHE_DIR: path.join(path.dirname(file), "cache") })
    const model = await core.readModel(device === "GPU" ? forGraphics(file) : file)
    const isInput = (port: string) => model.inputs.some((input: any) => input.getAnyName() === port)
    return {
        size(port, axis) {
            const size = (isInput(port) ? model.input(port) : model.output(port)).getPartialShape().getDimensions()[axis]
            return Number(typeof size === "object" ? size.getLength() : size)
        },
        async prepare(feed) {
            if (!small) model.reshape(Object.fromEntries(Object.entries(feed).map(([name, { shape }]) => [name, shape])))
            const compiled = await core.compileModel(model, device, device === "GPU" ? { INFERENCE_PRECISION_HINT: "f16", MODEL_PRIORITY: "LOW" } : { PERFORMANCE_HINT: "LATENCY", ...(threads && { INFERENCE_NUM_THREADS: threads }) })
            const request = compiled.createInferRequest()
            const type = (values: Values) => (values instanceof Float32Array ? "f32" : values instanceof Int32Array ? "i32" : "i64")
            const tensors = Object.fromEntries(Object.entries(feed).map(([name, { shape, values }]) => [name, new Tensor(type(values), shape, values)]))
            kept.push(core, compiled, tensors)
            return () => (small ? request.infer(tensors) : request.inferAsync(tensors))
        }
    }
}

// A model with its weights in a file of their own has to be read from the folder they are in.
function forGraphics(file: string): Buffer | string {
    const faster = pointwiseAsProducts(fs.readFileSync(file))
    if (!fs.existsSync(`${file}_data`)) return faster
    const copy = file.replace(/\.onnx$/, ".graphics.onnx")
    fs.writeFileSync(copy, faster)
    return copy
}

async function withOnnxruntime(file: string, { runtimeDir, threads = 0 }: NetworkOptions): Promise<Network> {
    const { InferenceSession, Tensor } = loadOnnxruntime(runtimeDir)
    // Threads that spin while they wait for the next window would keep the processor busy.
    const session = await InferenceSession.create(file, { intraOpNumThreads: threads, interOpNumThreads: 1, extra: { session: { intra_op: { allow_spinning: "0" } } } })
    return {
        size: (port, axis) => Number([...session.inputMetadata, ...session.outputMetadata].find(({ name }) => name === port)?.shape[axis]),
        async prepare(feed) {
            const type = (values: Values) => (values instanceof Float32Array ? "float32" : values instanceof Int32Array ? "int32" : "int64")
            const tensors = Object.fromEntries(Object.entries(feed).map(([name, { shape, values }]) => [name, new Tensor(type(values), values, shape)]))
            kept.push(session, tensors)
            return () => session.run(tensors)
        }
    }
}
