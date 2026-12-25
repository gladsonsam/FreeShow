import { TrainingCapture } from "../../training/TrainingCapture"
import { randomUUID } from "node:crypto"
import type { SttEngineOptions } from "../../../types/ai/AiSettings"
import { ToMain } from "../../../types/IPC/ToMain"
import { sendToMain } from "../../IPC/main"
import { LocalModelManager } from "../setup/LocalModelManager"
import { NemotronTranscriber } from "./models/NemotronTranscriber"
import type { HeardWindow, TranscriberSegment } from "./sttHelper"

type SttEngine = NemotronTranscriber
type SegmentListener = (segment: TranscriberSegment) => void

// engine id in the settings -> decoder, and the name written to service recordings
const ENGINES: Record<string, { driver: "nemotron" | "whisper" | "parakeet"; model: string }> = {
    nemotron: { driver: "nemotron", model: "Nemotron" },
    "lyrics-whisper": { driver: "whisper", model: "Whisper medium int8" },
    parakeet: { driver: "parakeet", model: "Parakeet TDT 0.6b v2 int8" }
}

const sanitizeError = (msg: string) => msg.replace(/\s+/g, " ").trim().slice(0, 200)

export class SpeechToText {
    static transcriberEngine: SttEngine | null = null
    private static trainingInfo: Record<string, unknown> = {}
    private static trainingSession = ""
    private static trainingSamples = 0
    private static trainingAnchorAt = 0
    static sessionToken = 0
    // Follows the lyrics on screen, next to the engine that hears words.
    private static follower: NemotronTranscriber | null = null
    private static followerStartMs: number | null = null // its clock starts later
    private static following = false
    private static segmentListeners = new Set<SegmentListener>()

    static async listen(engine: string, options: SttEngineOptions): Promise<{ started: boolean; error?: string }> {
        await this.stopInternal(false)
        const token = ++this.sessionToken

        const created = await this.createEngine(engine, options)
        if ("error" in created) return { started: false, error: created.error }

        if (token !== this.sessionToken) {
            created.transcriber.stop()
            return { started: false }
        }

        this.transcriberEngine = created.transcriber
        this.trainingSession = randomUUID()
        this.trainingSamples = 0
        this.trainingAnchorAt = 0
        this.trainingInfo = { engine, language: options.language || "en", model: options.model || ENGINES[engine].model }
        TrainingCapture.event("transcription_session_start", { transcriptionSessionId: this.trainingSession, engine, language: options.language || "en", model: options.model || ENGINES[engine].model, annotationStatus: "machine generated, unverified", segmentTiming: "decoder segment/window, not verified word timing" })

        try {
            await this.transcriberEngine.start()
        } catch (err) {
            console.error("STT start failed:", err)
            if (token === this.sessionToken) this.stopInternal(false)
            return { started: false, error: sanitizeError(String((err as Error)?.message || err)) }
        }

        if (token !== this.sessionToken) return { started: false }

        sendToMain(ToMain.AI_STATUS, { state: "listening" })
        if (engine === "parakeet") void this.startFollower(token)
        return { started: true }
    }

    static followLyrics(follow: boolean) {
        this.following = follow
        this.follower?.follow(follow)
    }

    // Extra help: without it, or if it fails, everything else keeps working.
    private static async startFollower(token: number) {
        const { ready } = await LocalModelManager.getStatus("lyrics-follower")
        if (!ready || token !== this.sessionToken) return

        const failed = (message: string) => {
            console.error("Lyrics follower stopped:", message)
            TrainingCapture.event("lyrics_follower_error", { message: sanitizeError(message) })
            if (this.follower === follower) this.follower = null
            void follower.stop(true)
        }
        const onWindow = (window: HeardWindow) => {
            const startedAt = this.followerStartMs
            if (this.follower !== follower || startedAt === null) return
            const endMs = window.endMs + startedAt
            TrainingCapture.event("lyrics_heard", { endMs, latencyMs: window.latencyMs })
            this.onWindow({ ...window, startMs: window.startMs + startedAt, endMs })
        }
        const follower = new NemotronTranscriber({}, () => {}, failed, undefined, "lyrics", onWindow)
        try {
            await follower.start()
        } catch (err) {
            return failed(String((err as Error)?.message || err))
        }
        if (token !== this.sessionToken) return void follower.stop(true)

        this.followerStartMs = null
        this.follower = follower
        follower.follow(this.following)
        TrainingCapture.event("lyrics_follower_start", { transcriptionSessionId: this.trainingSession })
    }

    static stop(discard = false) {
        return this.stopInternal(true, discard)
    }

    private static async stopInternal(emitStatus: boolean, discard = false) {
        this.sessionToken++
        const active = this.transcriberEngine
        this.transcriberEngine = null
        void this.follower?.stop(true)
        this.follower = null
        if (!active) return

        try {
            await active.stop(discard)
        } catch (err) {
            console.error("Error stopping STT engine:", err)
        }

        TrainingCapture.endAudio()
        TrainingCapture.event("transcription_session_end", { transcriptionSessionId: this.trainingSession, receivedSamples: this.trainingSamples })
        this.trainingSession = ""
        sendToMain(ToMain.AI_TRANSCRIPT, { text: "", interim: true })
        if (emitStatus) sendToMain(ToMain.AI_STATUS, { state: "stopped" })
    }

    static pushAudio(buffer: Uint8Array) {
        if (this.transcriberEngine && buffer?.byteLength) {
            TrainingCapture.audio(buffer)
            this.trainingSamples += Math.floor(buffer.byteLength / 2)
            const now = Date.now()
            if (now - this.trainingAnchorAt >= 5000) {
                this.trainingAnchorAt = now
                TrainingCapture.event("transcription_audio_anchor", { transcriptionSessionId: this.trainingSession, ...this.trainingInfo, sampleRate: 16000, receivedSamples: this.trainingSamples, blockSamples: Math.floor(buffer.byteLength / 2), receivedUtcMs: now, annotationStatus: "audio clock anchored at IPC receipt; capture latency uncalibrated" })
            }
        }
        this.transcriberEngine?.pushAudio(buffer)
        if (!this.follower) return
        this.followerStartMs ??= (this.trainingSamples - Math.floor(buffer.byteLength / 2)) / 16
        this.follower.pushAudio(buffer)
    }

    private static async createEngine(engine: string, options: SttEngineOptions): Promise<{ transcriber: SttEngine } | { error: string }> {
        if (ENGINES[engine]) {
            const status = await LocalModelManager.getStatus(engine)
            if (!status.ready) return { error: status.error || "Nemotron could not be initialized" }
            return { transcriber: new NemotronTranscriber({ ...options }, this.onSegment, this.onError, this.onInterim, ENGINES[engine].driver, this.onWindow) }
        }

        console.error(`Unknown STT engine: ${engine}`)
        return { error: "Unknown STT engine" }
    }

    static addSegmentListener = (listener: SegmentListener) => this.segmentListeners.add(listener)
    static removeSegmentListener = (listener: SegmentListener) => this.segmentListeners.delete(listener)

    private static onSegment = (segment: TranscriberSegment) => {
        TrainingCapture.event("transcript_segment", { transcriptionSessionId: this.trainingSession, ...this.trainingInfo, ...segment, annotationStatus: "machine generated, unverified" })
        sendToMain(ToMain.AI_TRANSCRIPT, segment)
        this.segmentListeners.forEach((listener) => listener(segment))
    }

    private static onInterim = (text: string) => {
        sendToMain(ToMain.AI_TRANSCRIPT, { text, interim: true })
    }

    private static onWindow = (window: HeardWindow) => {
        sendToMain(ToMain.AI_HEARD, window)
    }

    private static onError = (message: string) => {
        console.error("STT error:", message)
        this.stopInternal(false)
        sendToMain(ToMain.AI_STATUS, { state: "error", message: sanitizeError(message) })
    }
}
