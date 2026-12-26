import { TrainingCapture } from "../../training/TrainingCapture"
import { randomUUID } from "node:crypto"
import type { SttEngineOptions } from "../../../types/ai/AiSettings"
import { ToMain } from "../../../types/IPC/ToMain"
import { sendToMain } from "../../IPC/main"
import { LocalModelManager } from "../setup/LocalModelManager"
import { NemotronTranscriber } from "./models/NemotronTranscriber"
import type { HeardWindow, HeardWord, TranscriberSegment } from "./sttHelper"

type SttEngine = NemotronTranscriber
type SegmentListener = (segment: TranscriberSegment) => void

// engine id in the settings -> decoder, and the name written to service recordings
const ENGINES: Record<string, { driver: "nemotron" | "whisper" | "parakeet"; model: string }> = {
    nemotron: { driver: "nemotron", model: "Nemotron" },
    "lyrics-whisper": { driver: "whisper", model: "Whisper medium int8" },
    parakeet: { driver: "parakeet", model: "Parakeet TDT 0.6b v2 int8" }
}

type Helper = "lyrics" | "quick"
const HELPERS: Record<Helper, { model: string; event: string }> = {
    lyrics: { model: "lyrics-follower", event: "lyrics_follower" },
    quick: { model: "quick-listening", event: "quick_listening" }
}

const plain = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
const sanitizeError = (msg: string) => msg.replace(/\s+/g, " ").trim().slice(0, 200)

export class SpeechToText {
    static transcriberEngine: SttEngine | null = null
    private static trainingInfo: Record<string, unknown> = {}
    private static trainingSession = ""
    private static trainingSamples = 0
    private static trainingAnchorAt = 0
    static sessionToken = 0
    // Listen next to the engine that hears words: one follows the lyrics on screen, the other
    // hears speech as it is said. Their clocks start later.
    private static helpers: Partial<Record<Helper, { transcriber: NemotronTranscriber; startMs: number | null }>> = {}
    private static following = false
    private static settledMs = 0 // words before this were sent as final text
    private static settledWord = ""
    private static quickWords: HeardWord[] = []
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
        if (engine === "parakeet") {
            // one at a time: both prepare the graphics
            void this.startHelper("quick", token).then(() => this.startHelper("lyrics", token))
        }
        return { started: true }
    }

    static followLyrics(follow: boolean) {
        this.following = follow
        for (const helper of Object.values(this.helpers)) helper.transcriber.follow(follow)
    }

    // Extra help: without it, or if it fails, everything else keeps working.
    private static async startHelper(kind: Helper, token: number) {
        const { model, event } = HELPERS[kind]
        const { ready } = await LocalModelManager.getStatus(model)
        if (!ready || token !== this.sessionToken) return

        const failed = (message: string) => {
            console.error(`${model} stopped:`, message)
            TrainingCapture.event(`${event}_error`, { message: sanitizeError(message) })
            if (this.helpers[kind]?.transcriber === transcriber) delete this.helpers[kind]
            void transcriber.stop(true)
        }
        const onWindow = (window: HeardWindow) => {
            const helper = this.helpers[kind]
            if (helper?.transcriber !== transcriber || helper.startMs === null) return
            const { startMs } = helper
            const endMs = window.endMs + startMs
            if (kind === "quick")
                return this.onQuickWords(
                    window.words.map(({ text, atMs }) => ({ text, atMs: atMs + startMs })),
                    endMs,
                    window.latencyMs
                )
            TrainingCapture.event("lyrics_heard", { endMs, latencyMs: window.latencyMs })
            this.onWindow({ ...window, startMs: window.startMs + startMs, endMs })
        }
        const transcriber = new NemotronTranscriber({}, () => {}, failed, undefined, kind, onWindow)
        try {
            await transcriber.start()
        } catch (err) {
            return failed(String((err as Error)?.message || err))
        }
        if (token !== this.sessionToken) return void transcriber.stop(true)

        this.helpers[kind] = { transcriber, startMs: null }
        transcriber.follow(this.following)
        TrainingCapture.event(`${event}_start`, { transcriptionSessionId: this.trainingSession })
    }

    static stop(discard = false) {
        return this.stopInternal(true, discard)
    }

    private static async stopInternal(emitStatus: boolean, discard = false) {
        this.sessionToken++
        const active = this.transcriberEngine
        this.transcriberEngine = null
        for (const helper of Object.values(this.helpers)) void helper.transcriber.stop(true)
        this.helpers = {}
        this.settledMs = 0
        this.settledWord = ""
        this.quickWords = []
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
        for (const helper of Object.values(this.helpers)) {
            helper.startMs ??= (this.trainingSamples - Math.floor((buffer?.byteLength || 0) / 2)) / 16
            helper.transcriber.pushAudio(buffer)
        }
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

        this.settledMs = segment.endMs
        this.settledWord = plain(segment.text.split(/\s+/).pop() || "")
        if (this.helpers.quick) this.sendQuickWords()
    }

    private static onInterim = (text: string) => {
        if (!this.helpers.quick) sendToMain(ToMain.AI_TRANSCRIPT, { text, interim: true })
    }

    private static onQuickWords(words: HeardWord[], endMs: number, latencyMs?: number) {
        this.quickWords = words
        const text = this.sendQuickWords()
        TrainingCapture.event("speech_heard", { endMs, latencyMs, text })
    }
    private static sendQuickWords() {
        const words = this.quickWords.filter(({ atMs }) => atMs >= this.settledMs)
        // both time the word at the border a little differently
        if (words.length && plain(words[0].text) === this.settledWord && words[0].atMs - this.settledMs < 300) words.shift()
        const text = words.map((word) => word.text).join(" ")
        sendToMain(ToMain.AI_TRANSCRIPT, { text, interim: true })
        return text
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
