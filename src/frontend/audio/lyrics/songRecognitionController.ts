import { get, writable, type Unsubscriber } from "svelte/store"
import { ai, aiSttStatus, categories, shows, sttTempDisabled, textCache } from "../../stores"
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
    private queryAt = 0
    private ready = false
    private busy = false
    private dirty = true
    private pending: string | null = null
    private parts: { text: string; at: number }[] = []
    configure(enabled: boolean) {
        if (enabled === !!this.worker) return
        this.stop()
        if (!enabled) return
        try {
            const worker = (this.worker = new Worker(new URL("./songRecognition.worker.ts", import.meta.url), { type: "module" }))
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
    receive(part: { text: string; interim?: boolean; glue?: boolean }) {
        if (!this.worker || !this.canListen() || part.interim) return
        const now = Date.now()
        const text = part.text.trim()
        if (!text) {
            this.resetInput()
            return
        }
        this.parts = this.parts.filter((p) => now - p.at < 8000)
        if (part.glue && this.parts.length) this.parts[this.parts.length - 1].text += text
        else this.parts.push({ text, at: now })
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
            if (this.documents && documents.length === this.documents.length && documents.every((doc, i) => doc.id === this.documents![i].id && doc.title === this.documents![i].title && doc.text === this.documents![i].text)) {
                this.flush()
                return
            }
            this.documents = documents
            this.ready = false
            this.busy = true
            this.revision++
            songRecognition.update((s) => ({ ...s, status: "indexing", candidates: [] }))
            this.worker.postMessage({ type: "index", documents, revision: this.revision })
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
        this.worker.postMessage({ type: "query", text, revision: this.revision, request: ++this.request })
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
        this.ready = false
        this.busy = false
        this.dirty = true
        this.resetInput()
        songRecognition.set({ status: "off", count: 0, candidates: [] })
    }
}
export const songRecognitionController = new SongRecognitionController()
