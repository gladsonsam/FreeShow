// The models that hear a few languages well (setup/models/languageModels).
import { cpus } from "node:os"
import path from "node:path"
import type { SpeechFiles } from "../../setup/models/languageModels"
import { loadSherpa } from "../../setup/sherpa-onnx"
import { NemoRecognizer, type WindowRecognizer } from "./NemoRecognizer"

const SECONDS = 8
const THREADS = Math.min(4, Math.max(2, Math.floor(cpus().length / 4)))

export async function loadLanguageModel(modelDir: string, runtimeDir: string | undefined, files: SpeechFiles): Promise<WindowRecognizer> {
    if (files.runtime !== "sherpa-onnx") {
        const device = files.runtime === "openvino" ? NemoRecognizer.device(runtimeDir) : "CPU"
        const recognizer = new NemoRecognizer(SECONDS, device)
        await recognizer.load(modelDir, runtimeDir, files, THREADS)
        return recognizer
    }

    const file = (name: string) => path.join(modelDir, name)
    const recognizer = new (loadSherpa(runtimeDir).OfflineRecognizer)({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
            omnilingual: { model: file(files.encoder) },
            tokens: file("tokens.txt"),
            numThreads: THREADS,
            provider: "cpu"
        },
        decodingMethod: "greedy_search"
    })
    return {
        async recognize(samples) {
            const stream = recognizer.createStream()
            stream.acceptWaveform({ sampleRate: 16000, samples })
            recognizer.decode(stream)
            const { tokens = [], timestamps = [] } = recognizer.getResult(stream)
            return { tokens, timestamps }
        }
    }
}
