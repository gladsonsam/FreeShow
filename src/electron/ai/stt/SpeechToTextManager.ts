import { TrainingCapture } from "../../training/TrainingCapture"
import { randomUUID } from "node:crypto"
import type { SttEngineOptions } from "../../../types/ai/AiSettings"
import { ToMain } from "../../../types/IPC/ToMain"
import { sendToMain } from "../../IPC/main"
import { speechModel } from "../../../types/ai/speechModels"
import { LocalModelManager } from "../setup/LocalModelManager"
import { languageModel } from "../setup/models/languageModels"
import { NemotronTranscriber, type Engine } from "./models/NemotronTranscriber"
import { plainWord, type HeardWindow, type HeardWord, type TranscriberSegment } from "./sttHelper"

type SttEngine = NemotronTranscriber
type SegmentListener = (segment: TranscriberSegment) => void

// engine id in the settings -> decoder, and the name written to service recordings
const ENGINES: Record<string, { driver: Engine; model: string }> = {
    nemotron: { driver: "nemotron", model: "Nemotron" },
    "lyrics-whisper": { driver: "whisper", model: "Whisper medium int8" },
    parakeet: { driver: "parakeet", model: "Parakeet TDT 0.6b v2 int8" }
}

const engineOf = (id: string): { driver: Engine; model: string } | undefined =>
    ENGINES[id] ||
    (languageModel(id) && {
        driver: `language:${id}`,
        model: speechModel(id)?.name || id
    })
// A model that hears one language is not told which, and says so itself.
const languageOf = (id: string, language?: string) => language || (speechModel(id)?.languages.length === 1 ? speechModel(id)!.languages[0] : undefined)

// "beside" hears a language the engine does not know; which model that is depends on the language.
type Helper = "lyrics" | "quick" | "beside"
const HELPERS = {
    lyrics: {
        model: "lyrics-follower",
        event: "lyrics_follower",
        name: "w2v-BERT 2.0 lyrics"
    },
    quick: {
        model: "quick-listening",
        event: "quick_listening",
        name: "Parakeet TDT 0.6b v2 fp16"
    },
    beside: { model: "", event: "beside", name: "" }
}

// Quick listening hears speech for a fraction of the processor time. Once it has listened for long
// enough to have missed nothing, it writes the text, and the slower engine only looks for songs.
const TAKE_OVER_MS = 15000
const QUICK_SETTLE_MS = 5000 // it may hear words this recent once more
const SEGMENT_MS = 6000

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
    private static quickEndMs = 0
    private static quickSettledMs = 0
    private static takenOver = false // by quick listening
    private static easy = false
    private static segmentListeners = new Set<SegmentListener>()

    /** @param beside another model, for a language the engine does not know */
    static async listen(engine: string, options: SttEngineOptions, beside = ""): Promise<{ started: boolean; error?: string }> {
        options = { ...options, language: languageOf(engine, options.language) }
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
        this.trainingInfo = {
            engine,
            language: options.language || "en",
            model: options.model || engineOf(engine)!.model
        }
        TrainingCapture.event("transcription_session_start", {
            transcriptionSessionId: this.trainingSession,
            engine,
            language: options.language || "en",
            model: options.model || engineOf(engine)!.model,
            annotationStatus: "machine generated, unverified",
            segmentTiming: "decoder segment/window, not verified word timing"
        })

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
            void this.startHelper("quick", token)
                .then(() => this.startHelper("lyrics", token))
                .then(() => this.startHelper("beside", token, beside))
        } else void this.startHelper("beside", token, beside)
        return { started: true }
    }

    static followLyrics(follow: boolean) {
        this.following = follow
        for (const helper of Object.values(this.helpers)) helper.transcriber.follow(follow)
        this.easeOff()
    }

    static listenClosely() {
        this.helpers.quick?.transcriber.listenClosely()
    }

    // Finding a song takes one window in twelve seconds. More are only of use for final text, and
    // to mark slides when the lyrics follower doesn't.
    private static easeOff() {
        const easy = this.takenOver && (!this.following || !!this.helpers.lyrics)
        if (easy !== this.easy) this.transcriberEngine?.easeOff(easy)
        this.easy = easy
    }

    // Extra help: without it, or if it fails, everything else keeps working.
    private static async startHelper(kind: Helper, token: number, model = HELPERS[kind].model) {
        if (!model) return
        const { event } = HELPERS[kind]
        const language = languageOf(model)
        const report = (state: "listening" | "error", message?: string) => kind === "beside" && sendToMain(ToMain.AI_BESIDE_STATUS, { model, state, message })
        const { ready, error } = await LocalModelManager.getStatus(model)
        if (token !== this.sessionToken) return
        if (!ready) return void report("error", error)

        const failed = (message: string) => {
            console.error(`${model} stopped:`, message)
            TrainingCapture.event(`${event}_error`, {
                model,
                message: sanitizeError(message)
            })
            if (token === this.sessionToken) report("error", sanitizeError(message))
            if (this.helpers[kind]?.transcriber === transcriber) {
                delete this.helpers[kind]
                if (kind === "quick") this.takenOver = false
                this.easeOff()
            }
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
            if (kind === "beside") return this.onSaid(window, language, startMs)
            TrainingCapture.event("lyrics_heard", {
                endMs,
                latencyMs: window.latencyMs
            })
            this.onWindow({ ...window, startMs: window.startMs + startMs, endMs })
        }
        const onSegment = (segment: TranscriberSegment) => {
            const startMs = this.helpers[kind]?.startMs
            if (kind !== "beside" || startMs === undefined || startMs === null) return
            const final = {
                ...segment,
                startMs: segment.startMs + startMs,
                endMs: segment.endMs + startMs
            }
            TrainingCapture.event("beside_segment", {
                transcriptionSessionId: this.trainingSession,
                model,
                ...final,
                annotationStatus: "machine generated, unverified"
            })
            sendToMain(ToMain.AI_TRANSCRIPT, { ...final, beside: true })
        }
        const onInterim =
            kind === "beside"
                ? (text: string) =>
                      sendToMain(ToMain.AI_TRANSCRIPT, {
                          text,
                          interim: true,
                          language,
                          beside: true
                      })
                : undefined
        const driver: Engine = kind === "beside" ? `language:${model}` : kind
        const transcriber = new NemotronTranscriber({ language }, onSegment, failed, onInterim, driver, onWindow)
        try {
            await transcriber.start()
        } catch (err) {
            return failed(String((err as Error)?.message || err))
        }
        if (token !== this.sessionToken) return void transcriber.stop(true)

        this.helpers[kind] = { transcriber, startMs: null }
        this.easeOff()
        transcriber.follow(this.following)
        TrainingCapture.event(`${event}_start`, {
            transcriptionSessionId: this.trainingSession,
            model
        })
        report("listening")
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
        const { takenOver } = this
        if (takenOver && !discard) this.settleQuickWords(this.quickEndMs)
        this.takenOver = false
        this.easy = false
        this.settledMs = 0
        this.settledWord = ""
        this.quickWords = []
        this.quickEndMs = 0
        this.quickSettledMs = 0
        if (!active) return

        try {
            await active.stop(discard || takenOver)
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
        const samples = Math.floor((buffer?.byteLength || 0) / 2)
        const { quick } = this.helpers
        if (!this.takenOver && quick && quick.startMs !== null && this.trainingSamples / 16 - quick.startMs > TAKE_OVER_MS) {
            this.takenOver = true
            this.easeOff()
        }
        this.transcriberEngine?.pushAudio(buffer)
        for (const helper of Object.values(this.helpers)) {
            helper.startMs ??= (this.trainingSamples - samples) / 16
            helper.transcriber.pushAudio(buffer)
        }
    }

    private static async createEngine(engine: string, options: SttEngineOptions): Promise<{ transcriber: SttEngine } | { error: string }> {
        const known = engineOf(engine)
        if (known) {
            const status = await LocalModelManager.getStatus(engine)
            if (!status.ready) return { error: status.error || "Nemotron could not be initialized" }
            const onSegment = (segment: TranscriberSegment) => {
                if (!this.takenOver && !(segment.endMs <= this.quickSettledMs)) this.onSegment(segment)
            }
            return {
                transcriber: new NemotronTranscriber({ ...options }, onSegment, this.onError, this.onInterim, known.driver, languageModel(engine) ? (window) => this.onLanguageWindow(window, options.language) : this.onWindow)
            }
        }

        console.error(`Unknown STT engine: ${engine}`)
        return { error: "Unknown STT engine" }
    }

    static addSegmentListener = (listener: SegmentListener) => this.segmentListeners.add(listener)
    static removeSegmentListener = (listener: SegmentListener) => this.segmentListeners.delete(listener)

    private static onSegment = (segment: TranscriberSegment) => {
        TrainingCapture.event("transcript_segment", { transcriptionSessionId: this.trainingSession, ...this.trainingInfo, ...(this.takenOver && { model: HELPERS.quick.name }), ...segment, annotationStatus: "machine generated, unverified" })
        sendToMain(ToMain.AI_TRANSCRIPT, segment)
        this.segmentListeners.forEach((listener) => listener(segment))

        this.settledMs = segment.endMs
        this.settledWord = plainWord(segment.text.split(/\s+/).pop() || "")
        if (this.helpers.quick) this.sendQuickWords()
    }

    private static onInterim = (text: string) => {
        if (!this.helpers.quick) sendToMain(ToMain.AI_TRANSCRIPT, { text, interim: true })
    }

    private static onQuickWords(words: HeardWord[], endMs: number, latencyMs?: number) {
        // it did not listen while nobody spoke, so what came before will not change
        if (this.takenOver && endMs - this.quickEndMs > QUICK_SETTLE_MS) this.settleQuickWords(this.quickEndMs)
        this.quickWords = words
        this.quickEndMs = endMs
        if (this.takenOver && endMs - QUICK_SETTLE_MS - this.settledMs >= SEGMENT_MS) this.settleQuickWords(endMs - QUICK_SETTLE_MS)
        const text = this.sendQuickWords()
        TrainingCapture.event("speech_heard", { endMs, latencyMs, text })
    }
    private static unsettledWords(untilMs = Infinity) {
        const words = this.quickWords.filter(({ atMs }) => atMs >= this.settledMs && atMs < untilMs)
        // the word at the border can be timed a little differently each time
        if (words.length && plainWord(words[0].text) === this.settledWord && words[0].atMs - this.settledMs < 300) words.shift()
        return words.map((word) => word.text).join(" ")
    }
    private static settleQuickWords(endMs: number) {
        const text = this.unsettledWords(endMs)
        if (text) this.onSegment({ text, startMs: this.settledMs, endMs, language: "en", utteranceEnd: true })
        this.settledMs = this.quickSettledMs = Math.max(this.settledMs, endMs)
    }
    private static sendQuickWords() {
        const text = this.unsettledWords()
        sendToMain(ToMain.AI_TRANSCRIPT, { text, interim: true })
        return text
    }

    // Languages are written and spoken in more ways than words can be compared for, so what was said
    // in the last seconds is also looked up by its sound.
    private static SAID_MS = 8000
    private static onSaid(window: HeardWindow, language: string | undefined, offsetMs = 0) {
        const text = window.words
            .filter(({ atMs }) => atMs > window.endMs - this.SAID_MS)
            .map((word) => word.text)
            .join(" ")
        const said = {
            text,
            language,
            endMs: window.endMs + offsetMs,
            latencyMs: window.latencyMs
        }
        TrainingCapture.event("beside_heard", said)
        sendToMain(ToMain.AI_SAID, said)
    }
    private static onLanguageWindow(window: HeardWindow, language?: string) {
        this.onWindow(window)
        this.onSaid(window, language)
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
