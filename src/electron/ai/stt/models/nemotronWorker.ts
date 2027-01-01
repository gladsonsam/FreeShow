import { constants, setPriority } from "node:os"
import { LyricsDriver } from "./LyricsDriver"
import { ParakeetDriver } from "./ParakeetDriver"
import { loadLanguageModel } from "./languageRecognizer"
import { QuickDriver } from "./QuickDriver"
import { WhisperLyricsDriver } from "./WhisperLyricsDriver"
import type { TranscriptionDriver } from "../sttHelper"
import { NemotronDriver, type NemotronWorkerRequest, type NemotronWorkerResponse } from "./NemotronDriver"
export { NemotronDriver, int16ToFloat32 } from "./NemotronDriver"
export type { NemotronWorkerRequest, NemotronWorkerResponse } from "./NemotronDriver"

// IPC Utility Process Worker Entrypoint
const parentPort = (process as any).parentPort
if (parentPort) {
    // Native decoding must yield CPU time to the output renderers and audio.
    try {
        setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL)
    } catch (err) {
        console.warn("Could not lower transcription priority:", err)
    }
    let driver: TranscriptionDriver | null = null
    const post = (msg: NemotronWorkerResponse) => parentPort.postMessage(msg)

    setInterval(() => post({ type: "alive" }), 5000).unref?.()

    parentPort.on("message", async ({ data }: { data: NemotronWorkerRequest }) => {
        try {
            if (data.type === "start") {
                if (!data.modelDir) throw new Error("Local model directory is missing")
                const options = {
                    language: data.language,
                    decodeLanguage: data.decodeLanguage,
                    modelDir: data.modelDir,
                    runtimeDir: data.runtimeDir,
                    onSegment: (segment: import("../sttHelper").TranscriberSegment) => post({ type: "segment", segment }),
                    onInterim: (text: string) => post({ type: "interim", text }),
                    onWindow: (window: import("../sttHelper").HeardWindow) => post({ type: "window", window }),
                    onError: (message: string) => post({ type: "error", message })
                }
                const { files } = data
                const listening = files && {
                    seconds: 8,
                    language: data.language,
                    recognizer: () => loadLanguageModel(data.modelDir!, data.runtimeDir, files)
                }
                driver = listening ? new QuickDriver({ ...options, listening }) : data.engine === "lyrics" ? new LyricsDriver(options) : data.engine === "quick" ? new QuickDriver(options) : data.engine === "parakeet" ? new ParakeetDriver(options) : data.engine === "whisper" ? new WhisperLyricsDriver(options) : new NemotronDriver(options)
                await driver.start()
                post({ type: "ready" })
            } else if (data.type === "follow") {
                if (driver instanceof LyricsDriver || driver instanceof QuickDriver) driver.follow(data.follow)
            } else if (data.type === "closely") {
                if (driver instanceof QuickDriver) driver.listenClosely()
            } else if (data.type === "ease") {
                if (driver instanceof ParakeetDriver) driver.easeOff(data.easy)
            } else if (data.type === "audio") {
                if (data.skippedSamples && (driver instanceof WhisperLyricsDriver || driver instanceof ParakeetDriver || driver instanceof LyricsDriver || driver instanceof QuickDriver)) driver.skipAudio(data.skippedSamples)
                driver?.pushAudio(data.data)
                post({ type: "audio-ready" })
            } else if (data.type === "stop") {
                await driver?.stop()
                driver = null
                post({ type: "stopped" })
            }
        } catch (err) {
            post({ type: "error", message: String((err as Error)?.message || err) })
        }
    })
}
