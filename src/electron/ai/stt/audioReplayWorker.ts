import type { AudioLyricDocument } from "../../../frontend/audio/lyrics/audioLyricsSession"
import { AudioLyricsSession } from "../../../frontend/audio/lyrics/audioLyricsSession"
import { replayAudioFile } from "./replayAudioFile"
const parentPort = (process as any).parentPort
let abort: AbortController | null = null
parentPort?.on("message", async ({ data }: { data: { type: string; file: string; modelDir: string; ffmpeg: string; engine: "nemotron" | "whisper"; language: string; documents: AudioLyricDocument[]; preferredIds?: string[] } }) => {
    if (data.type === "cancelReplay") {
        abort?.abort()
        return
    }
    if (data.type !== "replay") return
    abort = new AbortController()
    try {
        const session = new AudioLyricsSession(data.documents, data.preferredIds || [])
        const result = await replayAudioFile({ file: data.file, modelDir: data.modelDir, ffmpeg: data.ffmpeg, engine: data.engine, language: data.language, signal: abort.signal, onSegment: (segment) => parentPort.postMessage({ type: "event", event: session.receive(segment) }), onProgress: (processedMs) => parentPort.postMessage({ type: "progress", processedMs }) })
        parentPort.postMessage({ type: "complete", processedMs: result.processedMs })
    } catch (error) {
        parentPort.postMessage({ type: "error", message: abort.signal.aborted ? "Replay cancelled" : String((error as Error).message) })
    }
})
