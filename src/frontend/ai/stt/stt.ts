import { get, writable } from "svelte/store"
import { languageOption } from "../../../types/ai/speechModels"
import { Main } from "../../../types/IPC/Main"
import { videoPlaybackPriority } from "../../audio/playbackPriority"
import { MicCapture } from "../../audio/micCapture"
import { requestMain, sendMain } from "../../IPC/main"
import { ai, aiSttStatus, sttBeside } from "../../stores"
import { logTrainingEvent } from "../../training/events"

export const audioLevelStore = writable<number>(0.0)

export function resolveSttEngine(): string {
    return get(ai)?.stt?.engine || "nemotron"
}

// A model that was downloaded while listening takes part from the next start.
export const modelsReady = writable(0)

type AudioLevelCallback = (level: number) => void

const CONSUMER_ID = "ai-stt"

export class SpeechToText {
    private static listeners = new Set<AudioLevelCallback>()

    private static sessionToken = 0

    static async enable() {
        const operationId = ++this.sessionToken

        // A large singing model can take time to load. Do not queue microphone audio
        // from that loading period and then present it as if it were current.
        if (resolveSttEngine() !== "nemotron") {
            const started = await this.restartEngine(operationId)
            if (operationId !== this.sessionToken) return { ok: false, aborted: true }
            if (!started.ok) return started
            const captured = await this.restartCapture(operationId)
            if (operationId !== this.sessionToken) return { ok: false, aborted: true }
            if (!captured.ok) sendMain(Main.AI_LISTEN_STOP)
            return captured
        }

        const captured = await this.restartCapture(operationId)
        if (operationId !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }
        if (!captured.ok) return captured

        const started = await this.restartEngine(operationId)
        if (operationId !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }

        if (!started.ok) {
            this.stopCapture()
            return started
        }

        return { ok: true }
    }

    static async restartEngine(operationId?: number) {
        const token = operationId ?? ++this.sessionToken
        const engine = resolveSttEngine()
        const { engineOptions: saved, languages = [], beside = "" } = get(ai)?.stt || {}
        const engineOptions = {
            language: languageOption(engine, languages),
            ...saved?.[engine]
        }
        sttBeside.set({ model: "", finalized: "", unprocessed: "" })

        const result = await requestMain(Main.AI_LISTEN_START, { engine, engineOptions, beside }, undefined, engine !== "nemotron" ? 180000 : 60000)

        if (token !== this.sessionToken) return { ok: false, aborted: true }
        if (!result?.started) return { ok: false, error: result?.error }

        return { ok: true }
    }

    static async restartCapture(operationId?: number) {
        const token = operationId ?? ++this.sessionToken
        this.stopCapture()

        const savedDeviceId = get(ai).stt?.micDeviceId || ""
        const savedLabel = get(ai).stt?.micDeviceLabel || ""
        const { id: deviceId, label } = await MicCapture.resolveDevice(savedDeviceId, savedLabel)
        const isSavedInput = savedLabel ? label === savedLabel : !savedDeviceId || deviceId === savedDeviceId
        logTrainingEvent("microphone", { label, savedLabel, isSavedInput })

        if (token !== this.sessionToken) return { ok: false, aborted: true }

        // Mute store update during initialization to avoid re-triggering component reactivity loop
        // A stand-in for a chosen input that is missing right now must not replace that choice
        if (deviceId && deviceId !== savedDeviceId && (!savedLabel || isSavedInput)) {
            const currentAi = get(ai)
            if (currentAi?.stt) {
                currentAi.stt.micDeviceId = deviceId
            }
        }

        try {
            await MicCapture.acquire(CONSUMER_ID, deviceId, {
                onBlock: (block) => sendMain(Main.AI_AUDIO_DATA, { buffer: block.bytes }),
                onLevel: (level) => this.emitAudioLevel(level),
                onError: (err) => {
                    console.error("[AI STT]", err)
                    this.emitAudioLevel(0)
                    aiSttStatus.set({ state: "error", message: "Microphone input stopped. Check the input and resume listening." })
                }
            })
        } catch (_) {
            return { ok: false, error: "No microphone access" }
        }

        if (token !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }

        return { ok: true }
    }

    static disable() {
        this.sessionToken++
        sendMain(Main.AI_LISTEN_STOP, { discard: get(videoPlaybackPriority) })
        this.stopCapture()
    }

    static onAudioLevel(callback: AudioLevelCallback): () => void {
        this.listeners.add(callback)
        return () => this.listeners.delete(callback)
    }

    private static emitAudioLevel(level: number) {
        const value = level < 0.04 ? 0 : level
        audioLevelStore.set(value)
        this.listeners.forEach((fn) => fn(value))
    }

    static stopCapture() {
        MicCapture.release(CONSUMER_ID)
        this.emitAudioLevel(0.0)
    }
}
