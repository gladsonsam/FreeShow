import { get, writable, type Unsubscriber } from "svelte/store"
import SongRecognitionWorker from "./songRecognition.worker?worker&inline"
import { Main } from "../../../types/IPC/Main"
import { sendMain } from "../../IPC/main"
import { ai, aiSttStatus, activeProject, categories, outputs, projects, shows, showsCache, sttTempDisabled, textCache } from "../../stores"
import { logTrainingEvent } from "../../training/events"
import { getActiveLyricsOutput } from "./activeOutput"
import { lyricSlides } from "./lyricSlides"
import type { HeardLetters } from "./lyricFollower"
import { slidesOnlyIn, type HeardWord, type HintSong, type SlideHint } from "./slideHint"
import type { Advice, AdvisorDocument } from "./songAdvisor"
import type { LyricCandidate } from "./songRecognition"

const SUGGESTION_MS = 25000
const STALE_MS = 12000
const READING_MS = 20000 // after a verse was heard
const DEFAULT_LATENCY_MS = 5000
const WINDOW_LATENCY_MS = 2000
const CAPTURE_LATENCY_MS = 300 // microphone to recognizer, and back to the screen

export const songRecognition = writable<{ status: "off" | "indexing" | "listening" | "error"; count: number; candidates: LyricCandidate[]; hint: SlideHint | null }>({ status: "off", count: 0, candidates: [], hint: null })
interface Heard {
    text: string
    words?: HeardWord[]
    letters?: HeardLetters
    sound?: boolean // in a language that is compared by its sound
    isReading?: boolean
    startMs?: number
    endMs: number
    latencyMs: number
    at: number
}
class SongRecognitionController {
    private worker: Worker | null = null
    private subscriptions: Unsubscriber[] = []
    private indexTimer: ReturnType<typeof setTimeout> | null = null
    private expiry: ReturnType<typeof setTimeout> | null = null
    private hintExpiry: ReturnType<typeof setTimeout> | null = null
    private dismissedHint = ""
    private hintMissed = false
    private movedAt = 0 // request number when the operator last changed slide
    private windowed = false // the engine sends overlapping windows, which say more than its final text
    private revision = 0
    private request = 0
    private documents: AdvisorDocument[] | null = null
    private preferredIds: string[] = []
    private queryAt = 0
    private queryEnd = 0
    private audioOrigin: number | null = null // wall clock when the audio clock was at zero
    private liveKey = ""
    private liveId = ""
    private liveSlideKey = ""
    private ready = false
    private busy = false
    private dirty = true
    private following = false
    private pending: Heard | null = null // only the newest of each counts
    private pendingLetters: Heard | null = null
    private pendingSound: Heard | null = null
    private queryIsSound = false
    private foundBySound = "" // the last song that was
    private readingUntil = 0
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
                    if (message.request === this.request && this.canListen()) {
                        if (message.advice) this.take(message.advice)
                        // an answer about the previous slide would point at the one just chosen
                        if (message.request > this.movedAt && message.hint !== undefined) this.takeHint(message.hint, message.followed)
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
        if (this.windowed || part.interim || !part.text.trim()) return
        this.listen(part.text.trim(), part.startMs, part.endMs ?? Date.now())
    }
    // The last seconds as heard now, several times per slide.
    receiveWindow({ words, letters, startMs, endMs, latencyMs }: { words: HeardWord[]; letters?: HeardLetters; startMs: number; endMs: number; latencyMs?: number }) {
        if (letters) {
            if (!this.worker || !this.canListen()) return
            this.pendingLetters = { text: "", letters, startMs, endMs, latencyMs: Math.min(STALE_MS, (latencyMs || 0) + CAPTURE_LATENCY_MS), at: Date.now() }
            this.flush()
            return
        }
        this.windowed = true
        this.listen(words.map((word) => word.text).join(" "), startMs, endMs, words)
    }
    receiveSound({ text, endMs, latencyMs }: { text: string; endMs: number; latencyMs?: number }) {
        if (!text || !this.worker || !this.canListen()) return
        this.pendingSound = { text, sound: true, isReading: Date.now() < this.readingUntil, endMs, latencyMs: latencyMs || 0, at: Date.now() }
        this.flush()
    }
    // Many songs are psalms. While one is read, its verses are wanted and not the song.
    setReading() {
        this.readingUntil = Date.now() + READING_MS
        const song = get(songRecognition).candidates[0]
        if (song && song.id === this.foundBySound) this.respond("expired", song.id)
    }
    private listen(text: string, startMs: number | undefined, endMs: number, words?: HeardWord[]) {
        if (!this.worker || !this.canListen()) return
        const now = Date.now()
        // The earliest arrival seen is the closest to real time; anything later is decoding delay.
        const origin = now - endMs
        this.audioOrigin = this.audioOrigin === null ? origin - (words ? WINDOW_LATENCY_MS : DEFAULT_LATENCY_MS) : Math.min(this.audioOrigin, origin)
        const latencyMs = Math.min(STALE_MS, Math.max(0, origin - this.audioOrigin))
        this.pending = {
            text,
            words,
            startMs,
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
        this.foundBySound = this.queryIsSound ? id : ""
        songRecognition.update((s) => ({ ...s, candidates: [advice.suggestion!] }))
        this.clearExpiry()
        this.expiry = setTimeout(() => this.respond("expired", id), SUGGESTION_MS)
    }
    dismissHint() {
        const { hint } = get(songRecognition)
        this.dismissedHint = hint?.text || ""
        this.setHint(null, "dismissed")
    }
    private takeHint(hint: SlideHint | null, followed = false) {
        if (Date.now() - this.queryAt > STALE_MS) return
        const shown = get(songRecognition).hint
        // One that has to be read and clicked stays up while some words are missed.
        if (!hint && shown?.otherLayout) return
        // A few misheard words should not make the mark blink.
        const firstMiss = !followed && !hint && !!shown && !this.hintMissed
        this.hintMissed = firstMiss
        if (firstMiss) return
        if (hint && (hint.text === this.dismissedHint || !get(shows)[hint.showId])) return
        this.setHint(hint, hint ? "suggested" : "expired")
    }
    private setHint(hint: SlideHint | null, reason: "suggested" | "dismissed" | "moved" | "expired" | "stopped") {
        if (this.hintExpiry) clearTimeout(this.hintExpiry)
        this.hintExpiry = hint ? setTimeout(() => this.setHint(null, "expired"), STALE_MS) : null
        const shown = get(songRecognition).hint
        if (shown?.showId === hint?.showId && shown?.layoutId === hint?.layoutId && shown?.index === hint?.index) return
        logTrainingEvent("slide_suggestion", { suggestion: hint, reason, audioEndMs: this.queryEnd, visible: !!hint && !get(ai).quiet })
        songRecognition.update((s) => ({ ...s, hint }))
    }
    // Tell the matcher what the audience sees, so it can stay quiet about it.
    private syncLive(edited = false) {
        const slide = getActiveLyricsOutput(get(outputs))?.slide
        // outputs also change many times a second for media and effects
        const slideKey = [slide?.id, slide?.layout, slide?.index].join()
        if (!edited && slideKey === this.liveSlideKey) return
        this.liveSlideKey = slideKey
        const show = slide?.id ? get(showsCache)[slide.id] : null
        let live: HintSong | null = null
        if (show && slide?.id) {
            const layoutId = slide.layout || show.settings?.activeLayout || ""
            const slides = lyricSlides(show, layoutId)
            const others = slidesOnlyIn(
                Object.keys(show.layouts || {})
                    .filter((id) => id !== layoutId)
                    .map((id) => lyricSlides(show, id)),
                slides
            )
            live = { id: slide.id, layoutId, index: slide.index ?? 0, isLyrics: this.isSong(slide.id), slides, others }
        }
        this.follow(!!live?.isLyrics)
        const key = JSON.stringify(live)
        if (key === this.liveKey) return
        this.liveKey = key
        this.movedAt = this.request
        const { hint } = get(songRecognition)
        if (live?.id !== this.liveId) this.dismissedHint = ""
        this.liveId = live?.id || ""
        const searching = hint?.otherLayout && !(live?.id === hint.showId && live.layoutId === hint.layoutId)
        if (!searching) this.setHint(null, "moved")
        this.worker?.postMessage({ type: "live", live })
        const suggested = get(songRecognition).candidates[0]
        if (suggested && live?.id === suggested.id) this.respond("shown", suggested.id)
    }
    private isSong(id: string) {
        const show = get(shows)[id]
        const category = get(categories)[show?.category || ""]
        return !!show && !category?.isArchive && (show.category === "song" || category?.icon === "song")
    }
    // Listening letter by letter is heavy work, so only while there are lyrics to compare with.
    private follow(following: boolean) {
        if (following === this.following) return
        this.following = following
        sendMain(Main.AI_FOLLOW_LYRICS, { follow: following })
    }
    private canListen() {
        return get(ai).enabled && !get(sttTempDisabled) && get(aiSttStatus).state === "listening"
    }
    private flush() {
        if (!this.worker || this.busy || this.indexTimer) return
        if (this.dirty) {
            this.dirty = false
            const allShows = get(shows)
            const documents: AdvisorDocument[] = Object.entries(get(textCache)).flatMap(([id, text]) => {
                const show = allShows[id]
                if (!show || !this.isSong(id) || typeof text !== "string" || !text.trim()) return []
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
        const heard = this.pendingLetters || this.pendingSound || this.pending
        if (!this.ready || !heard || !this.canListen()) return
        const { at, ...segment } = heard
        if (heard === this.pendingLetters) this.pendingLetters = null
        else if (heard === this.pendingSound) this.pendingSound = null
        else this.pending = null
        if (Date.now() - at >= STALE_MS) return this.flush()
        this.queryAt = at
        this.queryIsSound = !!segment.sound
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
        this.pendingLetters = null
        this.pendingSound = null
        this.windowed = false
        this.request++
        this.clearCandidates()
        this.setHint(null, "stopped")
    }
    private fail() {
        this.stop()
        songRecognition.set({ status: "error", count: 0, candidates: [], hint: null })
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
        this.follow(false)
        this.preferredIds = []
        this.ready = false
        this.busy = false
        this.dirty = true
        this.resetInput()
        songRecognition.set({ status: "off", count: 0, candidates: [], hint: null })
    }
}
export const songRecognitionController = new SongRecognitionController()
