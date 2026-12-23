import { get, writable, type Unsubscriber } from "svelte/store"
import SongRecognitionWorker from "./songRecognition.worker?worker&inline"
import { ai, aiSttStatus, activeProject, categories, outputs, projects, shows, showsCache, sttTempDisabled, textCache } from "../../stores"
import { logTrainingEvent } from "../../training/events"
import { getActiveLyricsOutput } from "./activeOutput"
import { lyricSlides } from "./lyricSlides"
import type { Advice, AdvisorDocument, LiveSong } from "./songAdvisor"
import type { LyricCandidate } from "./songRecognition"

const SUGGESTION_MS = 25000
const STALE_MS = 12000
const DEFAULT_LATENCY_MS = 5000

export const songRecognition = writable<{ status: "off" | "indexing" | "listening" | "error"; count: number; candidates: LyricCandidate[] }>({ status: "off", count: 0, candidates: [] })
class SongRecognitionController {
    private worker: Worker | null = null
    private subscriptions: Unsubscriber[] = []
    private indexTimer: ReturnType<typeof setTimeout> | null = null
    private expiry: ReturnType<typeof setTimeout> | null = null
    private revision = 0
    private request = 0
    private documents: AdvisorDocument[] | null = null
    private preferredIds: string[] = []
    private queryAt = 0
    private queryEnd = 0
    private audioOrigin: number | null = null // wall clock when the audio clock was at zero
    private liveKey = ""
    private liveSlideKey = ""
    private ready = false
    private busy = false
    private dirty = true
    private pending: {
        text: string
        startMs?: number
        endMs: number
        latencyMs: number
        at: number
    } | null = null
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
                    if (message.request === this.request && this.canListen()) this.take(message.advice)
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
                outputs.subscribe(() => this.syncLive()),
                showsCache.subscribe(() => this.syncLive(true)),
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
    receive(part: { text: string; interim?: boolean; startMs?: number; endMs?: number }) {
        if (!this.worker || !this.canListen() || part.interim || !part.text.trim()) return
        const now = Date.now()
        const endMs = part.endMs ?? now
        // The earliest arrival seen is the closest to real time; anything later is decoding delay.
        const origin = now - endMs
        this.audioOrigin = this.audioOrigin === null ? origin - DEFAULT_LATENCY_MS : Math.min(this.audioOrigin, origin)
        const latencyMs = Math.min(STALE_MS, Math.max(0, origin - this.audioOrigin))
        this.pending = {
            text: part.text.trim(),
            startMs: part.startMs,
            endMs,
            latencyMs,
            at: now
        }
        this.flush()
    }
    // The operator doesn't want this song now, so don't offer it again.
    dismiss(id: string) {
        this.worker?.postMessage({ type: "dismiss", id })
        this.respond("dismissed", id)
    }
    opened(id: string) {
        this.respond("opened", id)
    }
    private respond(response: "dismissed" | "opened" | "shown" | "expired", id: string) {
        logTrainingEvent("song_suggestion_response", { showId: id, response })
        this.clearCandidates()
    }
    private take(advice: Advice) {
        logTrainingEvent("song_prediction", {
            ...advice,
            audioEndMs: this.queryEnd,
            visible: !!advice.suggestion && !get(ai).quiet
        })
        if (!advice.suggestion || Date.now() - this.queryAt > STALE_MS) return
        const { id } = advice.suggestion
        if (!get(shows)[id] || id === getActiveLyricsOutput(get(outputs))?.slide?.id) return
        songRecognition.update((s) => ({ ...s, candidates: [advice.suggestion!] }))
        this.clearExpiry()
        this.expiry = setTimeout(() => this.respond("expired", id), SUGGESTION_MS)
    }
    // Tell the matcher what the audience sees, so it can stay quiet about it.
    private syncLive(edited = false) {
        const slide = getActiveLyricsOutput(get(outputs))?.slide
        // outputs also change many times a second for media and effects
        const slideKey = [slide?.id, slide?.layout, slide?.index].join()
        if (!edited && slideKey === this.liveSlideKey) return
        this.liveSlideKey = slideKey
        const show = slide?.id ? get(showsCache)[slide.id] : null
        const live: LiveSong | null =
            show && slide?.id
                ? {
                      id: slide.id,
                      index: slide.index ?? 0,
                      slides: lyricSlides(show, slide.layout || show.settings?.activeLayout)
                  }
                : null
        const key = JSON.stringify(live)
        if (key === this.liveKey) return
        this.liveKey = key
        this.worker?.postMessage({ type: "live", live })
        const suggested = get(songRecognition).candidates[0]
        if (suggested && live?.id === suggested.id) this.respond("shown", suggested.id)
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
            const documents: AdvisorDocument[] = Object.entries(get(textCache)).flatMap(([id, text]) => {
                const show = allShows[id]
                const category = show && allCategories[show.category || ""]
                if (!show || category?.isArchive || (show.category !== "song" && category?.icon !== "song") || typeof text !== "string" || !text.trim()) return []
                return [{ id, title: show.name, text, used: show.timestamps?.used || 0 }]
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
        if (!this.ready || !this.pending || !this.canListen()) return
        const { at, ...segment } = this.pending
        this.pending = null
        if (Date.now() - at >= STALE_MS) return
        this.queryAt = at
        this.queryEnd = segment.endMs
        this.busy = true
        this.worker.postMessage({ type: "query", ...segment, revision: this.revision, request: ++this.request })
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
        this.audioOrigin = null
        this.worker?.postMessage({ type: "reset" })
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
        this.liveKey = ""
        this.liveSlideKey = ""
        this.preferredIds = []
        this.ready = false
        this.busy = false
        this.dirty = true
        this.resetInput()
        songRecognition.set({ status: "off", count: 0, candidates: [] })
    }
}
export const songRecognitionController = new SongRecognitionController()
