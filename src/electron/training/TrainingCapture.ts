import { app, safeStorage, shell } from "electron"
import path from "node:path"
import fs from "node:fs"
import { config, getStoreValue, setStoreValue } from "../data/store"
import { getDataFolderRoot } from "../utils/files"
import type { TrainingConfig, TrainingOutputEvent, TrainingStatus } from "../../types/Training"
import { AudioLog } from "./AudioLog"
import { TrainingJournal } from "./Journal"
import { ObsCapture } from "./ObsCapture"
const defaults: TrainingConfig = { enabled: false, obsEnabled: false, obsUrl: "ws://127.0.0.1:4455", recordAudio: false }
export class TrainingCapture {
    private static journal: TrainingJournal | null = null
    private static obs: ObsCapture | null = null
    private static audioLog: AudioLog | null = null
    private static error = ""
    private static initialized = false
    static settings(): TrainingConfig {
        return { ...defaults, ...((config.get("trainingCapture" as any) as any) || {}) }
    }
    static status(): TrainingStatus {
        if (!this.initialized) {
            this.initialized = true
            this.restart()
        }
        return { ...this.settings(), file: this.journal?.file || "", obsConnected: !!this.obs?.connected, passwordSet: !!this.secret(), error: this.error }
    }
    static configure(input: Partial<TrainingConfig> & { obsPassword?: string }) {
        const next = { ...this.settings(), enabled: input.enabled ?? this.settings().enabled, obsEnabled: input.obsEnabled ?? this.settings().obsEnabled, obsUrl: input.obsUrl ?? this.settings().obsUrl, recordAudio: input.recordAudio ?? this.settings().recordAudio }
        const url = new URL(next.obsUrl)
        if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password) throw new Error("Use an OBS WebSocket URL without embedded credentials")
        if (input.obsPassword !== undefined) {
            if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure password storage is unavailable")
            const secrets = getStoreValue({ file: "ACCESS", key: "secrets" }) || {}
            setStoreValue({ file: "ACCESS", key: "secrets", value: { ...secrets, trainingOBS: input.obsPassword ? safeStorage.encryptString(input.obsPassword).toString("base64") : "" } })
        }
        config.set("trainingCapture" as any, next)
        this.initialized = true
        this.restart()
        return this.status()
    }
    private static secret(): string {
        return getStoreValue({ file: "ACCESS", key: "secrets" })?.trainingOBS || ""
    }
    private static restart() {
        this.stop()
        this.error = ""
        if (!this.settings().enabled) return
        try {
            let build: unknown = { kind: "development; no packaged revision marker" }
            try {
                build = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "public", "development-build.json"), "utf8"))
            } catch (_) {}
            this.journal = new TrainingJournal(path.join(getDataFolderRoot(), "TrainingLogs", new Date().toISOString().slice(0, 10)), app.getVersion(), build)
            if (this.settings().recordAudio) this.audioLog = new AudioLog(this.journal.file, (type, data) => this.record(type, data))
            if (this.settings().obsEnabled) {
                const encrypted = this.secret()
                const password = encrypted ? safeStorage.decryptString(Buffer.from(encrypted, "base64")) : ""
                this.obs = new ObsCapture(this.settings().obsUrl, password, (type, data) => this.record(type, data))
                this.obs.start()
            }
        } catch (_) {
            this.error = "Training capture could not start. Check the log folder and OBS configuration."
        }
    }
    private static record(type: string, data: unknown) {
        try {
            this.journal?.write(type, data)
        } catch (_) {
            this.error = "Training log write failed. Check free space and folder permissions."
        }
    }
    static output(event: TrainingOutputEvent) {
        if (!this.settings().enabled || !event || typeof event.outputId !== "string") return
        this.status()
        try {
            if (JSON.stringify(event).length > 2 * 1024 * 1024) return
            this.journal?.output({ ...event })
        } catch (_) {
            this.error = "Training log write failed. Check free space and folder permissions."
        }
    }
    static event(type: string, data: unknown) {
        if (!this.settings().enabled) return
        this.status()
        this.record(type, data)
    }
    // With OBS connected, only services are worth keeping: the PC is on all week.
    static audio(buffer: Uint8Array) {
        if (!this.audioLog) return
        if (this.obs && !this.obs.recording) return this.endAudio()
        try {
            this.audioLog.push(buffer)
        } catch (_) {
            this.audioLog = null
            this.error = "Audio could not be recorded. Check free space and folder permissions."
        }
    }
    static endAudio() {
        try {
            this.audioLog?.close()
        } catch (_) {
            this.error = "The audio recording could not be finished. Check free space."
        }
    }
    static openFolder() {
        return shell.openPath(path.join(getDataFolderRoot(), "TrainingLogs"))
    }
    static stop() {
        this.endAudio()
        this.audioLog = null
        this.obs?.stop()
        this.obs = null
        try {
            this.journal?.close()
        } catch (_) {}
        this.journal = null
    }
}
