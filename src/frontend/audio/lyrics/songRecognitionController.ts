import { get, writable, type Unsubscriber } from "svelte/store"
import SongRecognitionWorker from "./songRecognition.worker?worker&inline"
import { ai, aiSttStatus, activeProject, categories, projects, shows, showsCache, sttTempDisabled, textCache } from "../../stores"
import { Main } from "../../../types/IPC/Main"
import { requestMain } from "../../IPC/main"
import { lyricSlides, matchLyricSlide } from "./lyricSlides"
import type { LyricCandidate, LyricDocument } from "./songRecognition"

export const songRecognition = writable<{ status: "off" | "indexing" | "listening" | "error"; count: number; candidates: LyricCandidate[] }>({ status: "off", count: 0, candidates: [] })
class SongRecognitionController {
    private worker: Worker | null = null
    private subscriptions: Unsubscriber[] = []
    private indexTimer: ReturnType<typeof setTimeout> | null = null
    private expiry: ReturnType<typeof setTimeout> | null = null
    private revision = 0
    private request = 0
    private documents: LyricDocument[] | null = null
    private preferredIds: string[] = []
    private latestText = ""
    private latestAudioMs = 0
    private queryAt = 0
    private ready = false
    private busy = false
    private dirty = true
    private pending: string | null = null
    private parts: { text: string; at: number; audioMs: number }[] = []
    configure(enabled: boolean) {
        if (enabled === !!this.worker) return
        this.stop()
        if (!enabled) return
        try {
            const worker = (this.worker = new SongRecognitionWorker())
            worker.onmessage = (event) => {
                if (this.worker !== worker || event.data.revision !== this.revision) return
                const message = event.data
                if (message.type === "error") {
                    this.fail()
                    return
                }
                if (message.type === "ready") {
                    this.busy = false
                    this.ready = true
                    songRecognition.update((s) => ({ ...s, count: message.count, status: "listening" }))
                } else if (message.type === "result") {
                    this.busy = false
                    if (!this.dirty && this.pending === null && message.request === this.request && this.canListen() && Date.now() - this.queryAt < 12000) {
                        songRecognition.update((s) => ({ ...s, candidates: message.candidates }))
                        void this.resolveSlides(message.candidates, message.transcript || "", message.request, worker, message.revision)
                        this.clearExpiry()
                        this.expiry = setTimeout(() => this.clearCandidates(), Math.max(0, 12000 - (Date.now() - this.queryAt)))
                    }
                }
                this.flush()
            }
            worker.onerror = () => {
                if (this.worker === worker) this.fail()
            }
            const invalidate = () => {
                this.dirty = true
                if (get(songRecognition).candidates.some((candidate) => !get(shows)[candidate.id])) this.clearCandidates()
                if (this.indexTimer) clearTimeout(this.indexTimer)
                this.indexTimer = setTimeout(() => {
                    this.indexTimer = null
                    this.flush()
                }, 150)
            }
            this.subscriptions = [
                textCache.subscribe(invalidate),
                shows.subscribe(invalidate),
                categories.subscribe(invalidate),
                activeProject.subscribe(invalidate),
                projects.subscribe(invalidate),
                ai.subscribe(() => {
                    if (!this.canListen()) this.resetInput()
                }),
                aiSttStatus.subscribe(() => {
                    if (!this.canListen()) this.resetInput()
                }),
                sttTempDisabled.subscribe(() => {
                    if (!this.canListen()) this.resetInput()
                })
            ]
        } catch (_) {
            this.fail()
        }
    }
    receive(part: { text: string; interim?: boolean; glue?: boolean; endMs?: number }) {
        if (!this.worker || !this.canListen() || part.interim) return
        const now = Date.now()
        const text = part.text.trim()
        if (!text) return
        const audioMs = part.endMs ?? now
        this.parts = this.parts.filter((p) => audioMs - p.audioMs >= 0 && audioMs - p.audioMs < 30000)
        if (part.glue && this.parts.length) {
            this.parts[this.parts.length - 1].text += text
            this.parts[this.parts.length - 1].at = now
            this.parts[this.parts.length - 1].audioMs = audioMs
        } else this.parts.push({ text, at: now, audioMs })
        this.latestText = this.parts[this.parts.length - 1].text
        this.latestAudioMs = audioMs
        this.pending = this.parts
            .map((p) => p.text)
            .join(" ")
            .split(/\s+/)
            .slice(-40)
            .join(" ")
        this.flush()
    }
    private canListen() {
        return get(ai).enabled && !get(sttTempDisabled) && get(aiSttStatus).state === "listening"
    }
    private flush() {
        if (!this.worker || this.busy || this.indexTimer) return
        if (this.dirty) {
            this.dirty = false
            const allShows = get(shows),
                allCategories = get(categories)
            const documents: LyricDocument[] = Object.entries(get(textCache)).flatMap(([id, text]) => {
                const show = allShows[id]
                const category = show && allCategories[show.category || ""]
                if (!show || category?.isArchive || (show.category !== "song" && category?.icon !== "song") || typeof text !== "string" || !text.trim()) return []
                return [{ id, title: show.name, text }]
            })
            const preferredIds = (get(projects)[get(activeProject) || ""]?.shows || [])
                .map((entry) => entry.id)
                .filter((id): id is string => typeof id === "string")
                .sort()
            if (preferredIds.join("\n") === this.preferredIds.join("\n") && this.documents && documents.length === this.documents.length && documents.every((doc, i) => doc.id === this.documents![i].id && doc.title === this.documents![i].title && doc.text === this.documents![i].text)) {
                this.flush()
                return
            }
            this.documents = documents
            this.preferredIds = preferredIds
            this.ready = false
            this.busy = true
            this.revision++
            songRecognition.update((s) => ({ ...s, status: "indexing", candidates: [] }))
            this.worker.postMessage({ type: "index", documents, preferredIds, revision: this.revision })
            return
        }
        if (!this.ready || this.pending === null || !this.canListen()) return
        if (!this.parts.length || Date.now() - this.parts[this.parts.length - 1].at >= 8000) {
            this.pending = null
            return
        }
        this.queryAt = this.parts[this.parts.length - 1].at
        const text = this.pending
        this.pending = null
        this.busy = true
        this.worker.postMessage({ type: "query", text, transcript: this.latestText, audioMs: this.latestAudioMs, revision: this.revision, request: ++this.request })
    }
    private async resolveSlides(candidates: LyricCandidate[], transcript: string, request: number, worker: Worker, revision: number) {
        if (!transcript) return
        const resolved = await Promise.all(
            candidates.map(async (candidate) => {
                try {
                    const metadata = get(shows)[candidate.id]
                    if (!metadata) return { ...candidate, slide: null }
                    const cached = get(showsCache)[candidate.id]
                    const response = cached ? null : await requestMain(Main.SHOW, { id: candidate.id, name: metadata.name })
                    const show = cached || response?.content?.[1]
                    const override = get(projects)[get(activeProject) || ""]?.shows?.find((entry) => entry.id === candidate.id)?.layout
                    return { ...candidate, slide: show ? matchLyricSlide(transcript, lyricSlides(show, override || show.settings?.activeLayout)) : null }
                } catch (_) {
                    return { ...candidate, slide: null }
                }
            })
        )
        if (this.worker === worker && revision === this.revision && request === this.request && !this.dirty && this.pending === null && this.canListen() && Date.now() - this.queryAt < 12000) songRecognition.update((s) => ({ ...s, candidates: resolved }))
    }
    private clearExpiry() {
        if (this.expiry) clearTimeout(this.expiry)
        this.expiry = null
    }
    private clearCandidates() {
        this.clearExpiry()
        songRecognition.update((s) => ({ ...s, candidates: [] }))
    }
    private resetInput() {
        this.parts = []
        this.worker?.postMessage({ type: "reset", revision: this.revision })
        this.pending = null
        this.request++
        this.clearCandidates()
    }
    private fail() {
        this.stop()
        songRecognition.set({ status: "error", count: 0, candidates: [] })
    }
    private stop() {
        this.worker?.terminate()
        this.worker = null
        this.subscriptions.forEach((fn) => fn())
        this.subscriptions = []
        if (this.indexTimer) clearTimeout(this.indexTimer)
        this.indexTimer = null
        this.documents = null
        this.preferredIds = []
        this.ready = false
        this.busy = false
        this.dirty = true
        this.resetInput()
        songRecognition.set({ status: "off", count: 0, candidates: [] })
    }
}
export const songRecognitionController = new SongRecognitionController()
