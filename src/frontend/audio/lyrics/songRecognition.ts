// Pure, worker-safe retrieval. Similarities are evidence scores, never probabilities.
export interface LyricDocument {
    id: string
    title: string
    text: string
}
export interface LyricCandidate {
    id: string
    title: string
    excerpt: string
    score: number
    evidence?: number // rarity-weighted words actually matched, not a probability
    currentScore?: number
    contextScore?: number
    slide?: import("./lyricSlides").LyricSlideMatch | null
}
const wordSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null
export function lyricWords(text: string): string[] {
    const normalized = text.normalize("NFKC").toLowerCase().replace(/[’']/g, "")
    if (wordSegmenter) return [...wordSegmenter.segment(normalized)].filter((part) => part.isWordLike).map((part) => part.segment)
    return normalized.match(/[\p{L}\p{N}\p{M}]+/gu) || []
}

function orderedOverlap(a: string[], b: string[]) {
    const row = new Array(b.length + 1).fill(0)
    for (const word of a) {
        let previous = 0
        for (let j = 1; j <= b.length; j++) {
            const saved = row[j]
            row[j] = word === b[j - 1] ? previous + 1 : Math.max(row[j], row[j - 1])
            previous = saved
        }
    }
    return row[b.length]
}
export class LyricIndex {
    private docs = new Map<string, { title: string; words: string[]; positions: Map<string, number[]> }>()
    private postings = new Map<string, Set<string>>()
    constructor(documents: LyricDocument[]) {
        for (const doc of documents) {
            // Ignore single-letter/chord debris; retain combining marks in Indic scripts.
            const words = lyricWords(doc.text).filter((w) => !/^[a-z]$/i.test(w))
            if (words.length < 3) continue
            const positions = new Map<string, number[]>()
            words.forEach((word, i) => {
                if (!positions.has(word)) positions.set(word, [])
                positions.get(word)!.push(i)
            })
            this.docs.set(doc.id, { title: doc.title, words, positions })
            for (const word of positions.keys()) {
                if (!this.postings.has(word)) this.postings.set(word, new Set())
                this.postings.get(word)!.add(doc.id)
            }
        }
    }
    get size() {
        return this.docs.size
    }
    search(text: string, limit = 3): LyricCandidate[] {
        const query = this.words(text)
        const unique = [...new Set(query)]
        if (query.length < 3 || unique.length < 2 || (query.length > 24 && unique.length / query.length < 0.2)) return []
        const idf = (w: string) => this.idf(w)
        const total = unique.reduce((sum, w) => sum + idf(w), 0)
        const coarse = new Map<string, { weight: number; hits: number }>()
        for (const word of unique)
            for (const id of this.postings.get(word) || []) {
                const old = coarse.get(id) || { weight: 0, hits: 0 }
                coarse.set(id, { weight: old.weight + idf(word), hits: old.hits + 1 })
            }
        const candidates: LyricCandidate[] = []
        // Bound expensive alignment work; shortlist by corpus-weighted word evidence.
        const shortlist = [...coarse]
            .filter(([, v]) => v.hits >= 2)
            .sort((a, b) => b[1].weight - a[1].weight || a[0].localeCompare(b[0]))
            .slice(0, 80)
        for (const [id] of shortlist) {
            const match = this.align(id, query, unique, idf, total)
            if (match.score >= 0.4) candidates.push({ id, title: this.docs.get(id)!.title, ...match })
        }
        return candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit)
    }
    // How well one known song explains the words, however it ranks in the library.
    scoreOf(id: string, text: string) {
        const query = this.words(text)
        const unique = [...new Set(query)]
        if (!this.docs.has(id) || query.length < 3 || unique.length < 2) return { score: 0, evidence: 0, excerpt: "" }
        const idf = (w: string) => this.idf(w)
        return this.align(
            id,
            query,
            unique,
            idf,
            unique.reduce((sum, w) => sum + idf(w), 0)
        )
    }
    private words(text: string) {
        return lyricWords(text)
            .filter((w) => !/^[a-z]$/i.test(w))
            .slice(-32)
    }
    private idf(word: string) {
        return Math.log(1 + this.docs.size / (1 + (this.postings.get(word)?.size || 0)))
    }
    private align(id: string, query: string[], unique: string[], idf: (w: string) => number, total: number) {
        const doc = this.docs.get(id)!
        let score = 0,
            evidence = 0,
            excerpt = ""
        const starts = new Set<number>()
        for (const word of unique)
            for (const pos of doc.positions.get(word) || []) {
                starts.add(Math.max(0, pos - Math.floor(query.length / 2)))
                starts.add(Math.max(0, pos - query.length + 1))
            }
        // Pathological repeated songs must not create unbounded worker jobs.
        for (const start of [...starts].slice(0, 300)) {
            const span = doc.words.slice(start, start + query.length + 4)
            const overlap = new Set(span)
            const weight = unique.reduce((sum, w) => sum + (overlap.has(w) ? idf(w) : 0), 0)
            const order = (2 * orderedOverlap(query, span)) / (query.length + span.length)
            const value = 0.65 * order + (0.35 * weight) / total
            if (value > score) {
                score = value
                evidence = weight
                excerpt = span.join(" ")
            }
        }
        return { score, evidence, excerpt }
    }
}
