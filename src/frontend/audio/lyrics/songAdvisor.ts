// Decides whether live singing is worth interrupting the operator for. Silence is the
// normal answer: the operator already knows the planned set list, so a suggestion only
// helps when the congregation moves to a song that is not on screen.
import { heardWords } from "./heardWords"
import type { LyricSlide } from "./lyricSlides"
import { SlideFollower } from "./slideFollower"
import { LyricIndex, type LyricCandidate, type LyricDocument } from "./songRecognition"
import { sameLyrics } from "./songVersions"

export interface AdvisorDocument extends LyricDocument {
    used?: number // last time it was shown; most imported songs never have been
}
export interface LiveSong {
    id: string
    index: number
    slides: LyricSlide[]
}
export type AdvisorReason = "no-words" | "follows-live-song" | "no-match" | "weak" | "unconfirmed" | "already-handled" | "suggested"
export interface Advice {
    reason: AdvisorReason
    suggestion: LyricCandidate | null
    // What would be on screen if nobody was operating. Never shown; compared with the operator's choice afterwards.
    predicted: { showId: string; slideIndex: number | null; score: number } | null
    top: { id: string; title: string; score: number; evidence: number; planned: boolean } | null
}

const CONTEXT_MS = 30000
const HANDLED_MS = 10 * 60000 // don't bring the same song up again
const CONFIRM_MS = 40000
const LIVE_MIN = 0.35
const LEAD = 0.15 // a new song must explain the words this much better than the one on screen
const PLANNED = { score: 0.5, evidence: 9 }
const LIBRARY = { score: 0.6, evidence: 16 }

export class SongAdvisor {
    private index: LyricIndex
    private documents: Map<string, AdvisorDocument>
    private planned: Set<string>
    private follower = new SlideFollower()
    private live: LiveSong | null = null
    private parts: { words: string[]; endMs: number }[] = []
    private handled = new Map<string, number>()
    private candidate: { id: string; at: number } | null = null
    private clock = 0

    constructor(documents: AdvisorDocument[], plannedIds: string[] = [], previous?: SongAdvisor) {
        if (previous) {
            this.handled = previous.handled
            this.clock = previous.clock
            this.parts = previous.parts
        }
        this.index = new LyricIndex(documents)
        this.documents = new Map(documents.map((doc) => [doc.id, doc]))
        this.planned = new Set(plannedIds.filter((id) => this.documents.has(id)))
    }
    get size() {
        return this.index.size
    }
    reset() {
        this.parts = []
        this.candidate = null
    }
    setLive(live: LiveSong | null) {
        if (live?.id !== this.live?.id) {
            // Both the song leaving and the one arriving were the operator's choice.
            if (this.live) this.handled.set(this.live.id, this.clock)
            if (live) this.handled.set(live.id, this.clock)
            this.candidate = null
            this.follower.setSong(live?.slides || [])
        }
        this.live = live
    }
    dismiss(id: string) {
        this.handled.set(id, Infinity)
    }

    // latencyMs: how long after endMs the operator will see the answer
    receive(segment: { text: string; startMs?: number; endMs: number }, latencyMs = 0): Advice {
        if (segment.endMs < this.clock) this.restartClock()
        this.clock = segment.endMs
        const words = heardWords(segment.text)
        this.parts = this.parts.filter((part) => segment.endMs - part.endMs < CONTEXT_MS)
        if (words.length < 3) return { reason: "no-words", suggestion: null, predicted: this.holding(), top: null }
        this.parts.push({ words, endMs: segment.endMs })

        const current = words.join(" ")
        const context = this.parts.flatMap((part) => part.words).join(" ")
        const score = (id: string) => this.score(id, current, context)

        const live = this.live ? score(this.live.id) : { score: 0, evidence: 0 }
        const best = this.best(current, context, score)
        const top = best && { id: best.id, title: best.title, score: best.score, evidence: best.evidence || 0, planned: this.planned.has(best.id) }

        const isLive = !!this.live && (!best || best.id === this.live.id || live.score >= best.score - LEAD || this.same(best.id, this.live.id))
        if (this.live && isLive) {
            this.candidate = null
            const duration = segment.startMs === undefined ? 0 : segment.endMs - segment.startMs
            const slide = this.follower.locate(words, this.live.index, duration ? (words.length / duration) * latencyMs : 0)
            const predicted = slide ? { showId: this.live.id, slideIndex: slide.index, score: slide.score } : this.holding()
            return { reason: live.score >= LIVE_MIN || slide ? "follows-live-song" : "no-match", suggestion: null, predicted, top }
        }
        if (!best || !top) return { reason: "no-match", suggestion: null, predicted: this.holding(), top }

        const needed = top.planned ? PLANNED : LIBRARY
        if (top.score < needed.score || top.evidence < needed.evidence) return { reason: "weak", suggestion: null, predicted: this.holding(), top }

        const confirmed = this.candidate && this.same(this.candidate.id, best.id) && segment.endMs - this.candidate.at <= CONFIRM_MS
        this.candidate = { id: best.id, at: segment.endMs }
        if (!confirmed) return { reason: "unconfirmed", suggestion: null, predicted: this.holding(), top }

        const predicted = { showId: best.id, slideIndex: null, score: best.score }
        if (this.wasHandled(best.id)) return { reason: "already-handled", suggestion: null, predicted, top }
        this.handled.set(best.id, this.clock)
        return { reason: "suggested", suggestion: best, predicted, top }
    }

    // Turning the microphone off and on starts the audio clock from zero again.
    private restartClock() {
        for (const [id, at] of this.handled) this.handled.set(id, at - this.clock)
        this.reset()
    }
    private holding() {
        return this.live ? { showId: this.live.id, slideIndex: this.live.index, score: 0 } : null
    }
    private score(id: string, current: string, context: string) {
        const now = this.index.scoreOf(id, current)
        const recent = this.index.scoreOf(id, context)
        return { score: 0.6 * now.score + 0.4 * recent.score, evidence: Math.max(now.evidence, recent.evidence), excerpt: now.excerpt }
    }
    // Tonight's songs first, then songs this church has shown before, then the rest of the library.
    private best(current: string, context: string, score: (id: string) => { score: number; evidence: number; excerpt: string }): LyricCandidate | null {
        const rank = (ids: string[]) => ids.map((id) => ({ id, title: this.documents.get(id)!.title, ...score(id) })).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        const planned = rank([...this.planned].filter((id) => id !== this.live?.id))[0]
        const found = rank([...new Set([...this.index.search(current, 12), ...this.index.search(context, 12)].map((c) => c.id))])
        const first = found[0]
        if (!first) return planned?.score >= PLANNED.score ? planned : null
        if (planned && planned.score >= first.score - LEAD && planned.score >= PLANNED.score) return planned
        // the same song is often in the library several times
        const copies = found.filter((c) => c.score >= first.score - LEAD && this.same(c.id, first.id))
        return copies.sort((a, b) => (this.documents.get(b.id)!.used || 0) - (this.documents.get(a.id)!.used || 0) || b.score - a.score)[0] || first
    }
    private same(a: string, b: string) {
        if (a === b) return true
        const x = this.documents.get(a),
            y = this.documents.get(b)
        return !!x && !!y && sameLyrics(x, y)
    }
    private wasHandled(id: string) {
        for (const [other, at] of this.handled) if (this.clock - at < HANDLED_MS && this.same(other, id)) return true
        return false
    }
}
