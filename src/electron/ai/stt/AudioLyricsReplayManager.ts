import { utilityProcess } from "electron"
import fs from "node:fs/promises"
import path from "node:path"
import { uid } from "uid"
import type { AudioLyricsEvent, AudioLyricsReplayRequest, AudioLyricsReplayUpdate } from "../../../types/AutoLyricsReplay"
import { ToMain } from "../../../types/IPC/ToMain"
import { lyricSlides, matchLyricSlide } from "../../../frontend/audio/lyrics/lyricSlides"
import { sendToMain } from "../../IPC/main"
import { getStore } from "../../data/store"
import { getDataFolderPath } from "../../utils/files"
import { resolveFfmpegPath } from "../../streaming/ffmpegManager"
import { LocalModelManager } from "../setup/LocalModelManager"
export class AudioLyricsReplayManager {
    private static active: { child: Electron.UtilityProcess; sessionId: string; clientId: string; fileName: string; processedMs: number } | null = null
    private static starting = false
    private static generation = 0
    static async start(request: AudioLyricsReplayRequest): Promise<{ sessionId?: string; error?: string }> {
        if (this.active || this.starting) return { error: "A recording is already being processed." }
        this.starting = true
        const generation = ++this.generation
        try {
            if (!request.clientId || !request.file || !["nemotron", "whisper"].includes(request.engine) || !Array.isArray(request.documents) || request.documents.length > 50000) return { error: "Invalid audio replay request." }
            if (!(await fs.stat(request.file)).isFile()) return { error: "Select an audio file." }
            const engineId = request.engine === "whisper" ? "lyrics-whisper" : "nemotron"
            const status = await LocalModelManager.getStatus(engineId)
            if (!status.ready) return { error: status.error || "Install the selected local model first." }
            const ffmpeg = await resolveFfmpegPath()
            if (!ffmpeg) return { error: "FFmpeg is required to decode the recording." }
            if (generation !== this.generation) return { error: "Replay cancelled" }
            const sessionId = uid(12)
            const child = utilityProcess.fork(path.join(__dirname, "audioReplayWorker.js"), [], { serviceName: "FreeShow Auto Lyrics audio replay" })
            const current = { child, sessionId, clientId: request.clientId, fileName: path.basename(request.file), processedMs: 0 }
            this.active = current
            let chain = Promise.resolve()
            const nativeShows = new Map<string, any>()
            const emit = (state: AudioLyricsReplayUpdate["state"], extra: Partial<AudioLyricsReplayUpdate> = {}) => {
                if (this.active === current) sendToMain(ToMain.AUTO_LYRICS_REPLAY, { sessionId: current.sessionId, clientId: current.clientId, fileName: current.fileName, processedMs: current.processedMs, state, ...extra })
            }
            child.on("message", (message: { type: string; event?: AudioLyricsEvent; processedMs?: number; message?: string }) => {
                if (this.active !== current) return
                chain = chain
                    .then(async () => {
                        if (this.active !== current) return
                        if (message.type === "event" && message.event) {
                            const event = message.event
                            const showIndex = getStore("SHOWS") || {}
                            for (const candidate of event.candidates) {
                                const metadata = showIndex[candidate.id]
                                if (!metadata) continue
                                try {
                                    let show = nativeShows.get(candidate.id)
                                    if (!show) {
                                        // Filename comes from the app's own show index, not the IPC document title.
                                        const name = path.basename(metadata.name || candidate.id) + ".show"
                                        const parsed = JSON.parse(await fs.readFile(path.join(getDataFolderPath("shows"), name), "utf8"))
                                        show = Array.isArray(parsed) ? parsed[1] : parsed
                                        nativeShows.set(candidate.id, show)
                                    }
                                    candidate.slide = matchLyricSlide(event.transcript, lyricSlides(show, request.layoutOverrides?.[candidate.id] || show.settings?.activeLayout))
                                } catch (_) {
                                    candidate.slide = null
                                }
                            }
                            current.processedMs = event.audioMs
                            emit("running", { event })
                        } else if (message.type === "progress") {
                            current.processedMs = message.processedMs || current.processedMs
                            emit("running")
                        } else if (message.type === "complete" || message.type === "error") {
                            current.processedMs = message.processedMs || current.processedMs
                            emit(message.type === "complete" ? "complete" : "error", message.message ? { error: message.message } : {})
                            this.active = null
                            child.kill()
                        }
                    })
                    .catch(() => {
                        emit("error", { error: "Could not process the recording." })
                        this.active = null
                        child.kill()
                    })
            })
            child.on("exit", () => {
                if (this.active === current) {
                    emit("error", { error: "Audio replay process exited unexpectedly." })
                    this.active = null
                }
            })
            emit("preparing")
            child.postMessage({ type: "replay", file: request.file, modelDir: LocalModelManager.getModelDir(engineId), ffmpeg, engine: request.engine, language: request.language || "en", documents: request.documents, preferredIds: request.preferredIds || [] })
            return { sessionId }
        } catch (error) {
            return { error: String((error as Error).message) }
        } finally {
            this.starting = false
        }
    }
    static stop() {
        this.generation++
        const current = this.active
        if (!current) return
        this.active = null
        sendToMain(ToMain.AUTO_LYRICS_REPLAY, { sessionId: current.sessionId, clientId: current.clientId, fileName: current.fileName, processedMs: current.processedMs, state: "cancelled" })
        current.child.postMessage({ type: "cancelReplay" })
        setTimeout(() => current.child.kill(), 3000).unref?.()
    }
}
