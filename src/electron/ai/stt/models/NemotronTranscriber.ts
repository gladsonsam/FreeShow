import path from "path"
import { LiveAudioQueue } from "../liveAudioQueue"
import type { SttEngineOptions } from "../../../../types/ai/AiSettings"
import { LocalModelManager } from "../../setup/LocalModelManager"
import { ensureOpenvino, isOpenvinoReady } from "../../setup/openvino"
import { ensureSherpaRuntime, getSherpaWorkerEnv, isSherpaRuntimeReady } from "../../setup/sherpa-onnx"
import { NemotronSetupManager } from "../../setup/models/nemotron"
import { languageModel, languageModelSetup } from "../../setup/models/languageModels"
import { LyricsFollowerSetupManager } from "../../setup/models/lyricsFollower"
import { LyricsWhisperSetupManager } from "../../setup/models/lyricsWhisper"
import { ParakeetSetupManager } from "../../setup/models/parakeet"
import { QuickListeningSetupManager } from "../../setup/models/quickListening"
import type { HeardWindow, TranscriberSegment } from "../sttHelper"
import type { NemotronWorkerRequest, NemotronWorkerResponse } from "./nemotronWorker"

const ENGINES = {
    nemotron: { id: "nemotron", setup: NemotronSetupManager },
    whisper: { id: "lyrics-whisper", setup: LyricsWhisperSetupManager },
    parakeet: { id: "parakeet", setup: ParakeetSetupManager },
    lyrics: { id: "lyrics-follower", setup: LyricsFollowerSetupManager },
    quick: { id: "quick-listening", setup: QuickListeningSetupManager }
}

export type Engine = keyof typeof ENGINES | `language:${string}` // or a model for some languages, by its id

const WORKER_START_TIMEOUT = 30000
const WORKER_FLUSH_TIMEOUT = 3000
const WORKER_STALL_TIMEOUT = 60000
const WORKER_STALL_CHECK_INTERVAL = 5000

export class NemotronTranscriber {
    private options: SttEngineOptions
    private onSegment: (segment: TranscriberSegment) => void
    private onError: (message: string) => void
    private onInterim?: (text: string) => void

    private child: Electron.UtilityProcess | null = null
    private stopped = false

    private readyResolve: ((ok: boolean) => void) | null = null
    private stoppedResolve: (() => void) | null = null
    private startErrorMessage = ""

    private lastWorkerMessageAt = 0
    private stallTimer: NodeJS.Timeout | null = null
    private restarting = false
    private modelDir = ""
    private runtimeDir = ""
    private following = false
    private easy = false
    private audioQueue = new LiveAudioQueue((data, skippedSamples) => {
        if (this.child) this.post(this.child, { type: "audio", data, skippedSamples })
    })

    constructor(
        options: SttEngineOptions,
        onSegment: (segment: TranscriberSegment) => void,
        onError: (message: string) => void,
        onInterim?: (text: string) => void,
        private engine: Engine = "nemotron",
        private onWindow?: (window: HeardWindow) => void
    ) {
        this.options = options
        this.onSegment = onSegment
        this.onError = onError
        this.onInterim = onInterim
    }

    async start() {
        const { id, setup } = this.model
        this.modelDir = LocalModelManager.getModelDir(id)
        this.runtimeDir = LocalModelManager.getEngineDir(this.usesOpenvino ? "openvino" : "sherpa-onnx")
        if (!(this.usesOpenvino ? isOpenvinoReady : isSherpaRuntimeReady)(this.runtimeDir)) {
            await (this.usesOpenvino ? ensureOpenvino : ensureSherpaRuntime)(this.runtimeDir, setup.getDownloadManager())
        }
        if (this.stopped) return false
        if (await this.startWorker()) return true
        if (this.stopped) return false
        if (this.startErrorMessage) throw new Error(this.startErrorMessage)

        // Never run native inference on Electron's main thread: it can block output IPC.
        throw new Error("Could not start the transcription process. Resume listening to retry.")
    }

    async stop(discard = false) {
        this.stopped = true
        this.clearStallTimer()
        this.audioQueue.clear()

        const { child } = this
        this.child = null

        this.readyResolve?.(false)
        if (child && discard) {
            try {
                child.kill()
            } catch {}
        } else if (child) {
            try {
                this.post(child, { type: "stop" })
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, WORKER_FLUSH_TIMEOUT)
                    this.stoppedResolve = () => {
                        clearTimeout(timer)
                        resolve()
                    }
                })
            } catch {}
            try {
                child.kill()
            } catch {}
        }

        return true
    }

    pushAudio(buffer: Uint8Array) {
        if (this.child) {
            if (this.engine !== "nemotron") this.audioQueue.push(buffer)
            else this.post(this.child, { type: "audio", data: buffer })
            return true
        }
        return false
    }

    private get model() {
        const known = ENGINES[this.engine as keyof typeof ENGINES]
        if (known) return { ...known, language: undefined }
        const id = this.engine.replace("language:", "")
        return { id, setup: languageModelSetup(id)!, language: languageModel(id) }
    }
    private get usesOpenvino() {
        return this.engine === "lyrics" || this.engine === "quick" || this.model.language?.runtime === "openvino"
    }

    // whether there is a song to follow
    follow(following: boolean) {
        this.following = following
        if (this.child) this.post(this.child, { type: "follow", follow: following })
    }

    // a Bible reference is being said
    listenClosely() {
        if (this.child) this.post(this.child, { type: "closely" })
    }

    // whether listening less often will do
    easeOff(easy: boolean) {
        this.easy = easy
        if (this.child) this.post(this.child, { type: "ease", easy })
    }

    private async startWorker(): Promise<boolean> {
        let child: Electron.UtilityProcess
        try {
            const { utilityProcess } = require("electron") as typeof import("electron")
            if (!utilityProcess?.fork) return false
            child = utilityProcess.fork(path.join(__dirname, "./nemotronWorker.js"), [], {
                serviceName: "FreeShow AI transcription",
                env: this.usesOpenvino ? process.env : getSherpaWorkerEnv(this.runtimeDir)
            })
        } catch (err) {
            console.error("[nemotron] Could not spawn the decode process:", err)
            return false
        }

        this.child = child
        this.audioQueue.clear()
        this.lastWorkerMessageAt = Date.now()
        this.armStallWatchdog()

        child.on("message", (msg: NemotronWorkerResponse) => {
            if (this.child === child) this.handleWorkerMessage(msg)
        })
        child.on("exit", (code) => {
            if (this.child !== child) return
            this.child = null
            this.readyResolve?.(false)
            this.stoppedResolve?.()
            if (!this.stopped) this.onError(`Nemotron transcription process exited unexpectedly (code ${code})`)
        })

        this.post(child, {
            type: "start",
            engine: this.engine,
            files: this.model.language?.files,
            language: this.options.language || "en",
            decodeLanguage: this.options.language,
            modelDir: this.modelDir,
            runtimeDir: this.runtimeDir
        })
        if (this.following) this.post(child, { type: "follow", follow: true })
        if (this.easy) this.post(child, { type: "ease", easy: true })

        const ok = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(
                () => {
                    this.readyResolve = null
                    resolve(false)
                },
                this.engine !== "nemotron" ? 120000 : WORKER_START_TIMEOUT
            )
            this.readyResolve = (value: boolean) => {
                clearTimeout(timer)
                this.readyResolve = null
                resolve(value)
            }
        })

        if (!ok) {
            this.child = null
            try {
                child.kill()
            } catch {}
        }
        return ok
    }

    private handleWorkerMessage(message: NemotronWorkerResponse) {
        if (!message || typeof message !== "object") return
        this.lastWorkerMessageAt = Date.now()

        const handlers: Record<string, () => void> = {
            "audio-ready": () => {
                if (this.engine !== "nemotron") this.audioQueue.acknowledge()
            },
            segment: () => message.type === "segment" && this.onSegment(message.segment),
            interim: () => message.type === "interim" && this.onInterim?.(message.text),
            window: () => message.type === "window" && this.onWindow?.(message.window),
            ready: () => this.readyResolve?.(true),
            stopped: () => this.stoppedResolve?.(),
            error: () => {
                if (message.type !== "error") return
                if (this.readyResolve) {
                    this.startErrorMessage = message.message
                    this.readyResolve(false)
                } else if (!this.stopped) {
                    this.onError(message.message)
                }
            }
        }

        handlers[message.type]?.()
    }

    private post(child: Electron.UtilityProcess, message: NemotronWorkerRequest) {
        try {
            child.postMessage(message)
        } catch (err) {
            console.error("[nemotron] Failed to reach the decode process:", err)
        }
    }

    private clearStallTimer() {
        if (this.stallTimer) {
            clearInterval(this.stallTimer)
            this.stallTimer = null
        }
    }

    private armStallWatchdog() {
        this.clearStallTimer()
        this.stallTimer = setInterval(() => void this.checkStall(), WORKER_STALL_CHECK_INTERVAL)
        this.stallTimer.unref?.()
    }

    private async checkStall() {
        if (this.stopped || this.restarting || !this.child) return
        if (Date.now() - this.lastWorkerMessageAt < WORKER_STALL_TIMEOUT) return

        this.restarting = true

        // likely just not speaking
        console.info(`[nemotron] Decode process went silent for ${Math.round((Date.now() - this.lastWorkerMessageAt) / 1000)}s - restarting process`)

        const { child } = this
        this.child = null
        try {
            child?.kill()
        } catch {}
        this.onInterim?.("")

        try {
            const ok = await this.startWorker()
            if (!ok && !this.stopped) this.onError(this.startErrorMessage || "Nemotron transcription process could not be restarted")
        } finally {
            this.restarting = false
        }
    }
}
