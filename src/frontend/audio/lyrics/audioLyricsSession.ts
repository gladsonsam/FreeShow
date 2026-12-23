import { preferProjectVersion } from "./songVersions"
import { LyricIndex, type LyricDocument } from "./songRecognition"
import { matchLyricSlide, type LyricSlide } from "./lyricSlides"
export interface AudioLyricDocument extends LyricDocument {
    slides?: LyricSlide[]
}
export class AudioLyricsSession {
    private preferredIds: Set<string>
    private index: LyricIndex
    private documents: Map<string, AudioLyricDocument>
    private parts: { text: string; endMs: number }[] = []
    private currentId = ""
    private currentAt = 0
    private anchors = new Map<string, number>()
    constructor(documents: AudioLyricDocument[], preferredIds: string[] = []) {
        this.preferredIds = new Set(preferredIds)
        this.index = new LyricIndex(documents)
        this.documents = new Map(documents.map((d) => [d.id, d]))
    }
    reset() {
        this.parts = []
        this.anchors.clear()
        this.currentId = ""
        this.currentAt = 0
    }
    get size() {
        return this.index.size
    }
    receive(segment: { text: string; endMs: number; glue?: boolean }) {
        this.parts = this.parts.filter((p) => segment.endMs - p.endMs < 30000)
        if (segment.text.trim()) {
            if (segment.glue && this.parts.length) this.parts[this.parts.length - 1].text += segment.text
            else this.parts.push({ text: segment.text.trim(), endMs: segment.endMs })
        }
        const text = this.parts
            .map((p) => p.text)
            .join(" ")
            .split(/\s+/)
            .slice(-40)
            .join(" ")
        return this.searchEvidence(text, segment.text, segment.endMs)
    }
    searchEvidence(text: string, transcript: string, endMs: number) {
        const contextual = this.index.search(text)
        const current = this.index.search(transcript)
        const merged = new Map(contextual.map((candidate) => [candidate.id, candidate]))
        for (const candidate of current) merged.set(candidate.id, candidate)
        const ranked = [...merged.values()]
            .map((candidate) => {
                const currentScore = current.find((row) => row.id === candidate.id)?.score || 0
                const contextScore = contextual.find((row) => row.id === candidate.id)?.score || 0
                return { ...candidate, score: 0.7 * currentScore + 0.3 * contextScore, currentScore, contextScore }
            })
            .filter((candidate) => candidate.score >= 0.4)
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
        const projectVersionApplied = preferProjectVersion(ranked, this.documents, this.preferredIds)
        let continuityApplied = false
        const previousSong = ranked.find((candidate) => candidate.id === this.currentId)
        if (previousSong && ranked[0].id !== previousSong.id && endMs - this.currentAt < 30000 && previousSong.score >= 0.5 && ranked[0].score - previousSong.score <= 0.12) {
            ranked.splice(ranked.indexOf(previousSong), 1)
            ranked.unshift(previousSong)
            continuityApplied = true
        }
        if (ranked[0]?.score >= 0.55) {
            this.currentId = ranked[0].id
            this.currentAt = endMs
        }
        const candidates = ranked.map((candidate) => {
            const slide = matchLyricSlide(transcript, this.documents.get(candidate.id)?.slides || [], this.anchors.get(candidate.id))
            if (slide && !slide.ambiguous) this.anchors.set(candidate.id, slide.index)
            return { ...candidate, slide }
        })
        return { audioMs: endMs, transcript, evidence: text, candidates, continuityApplied, projectVersionApplied }
    }
}
