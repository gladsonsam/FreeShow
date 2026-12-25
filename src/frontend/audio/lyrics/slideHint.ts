import type { LyricSlide } from "./lyricSlides"
import { lyricWords } from "./songRecognition"

export interface HeardWord {
    text: string
    atMs: number // on the audio clock
}
export interface HintSong {
    id: string
    layoutId: string
    index: number // slide the audience sees
    slides: LyricSlide[] // the layout being shown
    isLyrics?: boolean // in a song category, so worth following
    others?: LyricSlide[] // slides of the same song that only its other layouts have
}
export interface SlideHint {
    showId: string
    layoutId: string
    index: number
    text: string
    otherLayout: boolean // not in the layout being shown, so the operator can't just click it
}
type SongWord = { word: string; slide: LyricSlide }

const HEARD_WORDS = 24
const GAP = 0.6
const MISS = 0.7
const MIN_MATCH = 2.5
const OTHER_LAYOUT_MATCH = 5 // nobody expects these words, so they have to be clearer
const REMEMBER_MS = 3 * 60000
// Operators change slides during the last line, not after it. The look-ahead covers the
// delay before a hint is seen, plus this much time to press the key.
const REACT_MS = 4500
const MAX_LEAD_WORDS = 14

const plain = (text: string) => lyricWords(text).join(" ")
const songWords = (slides: LyricSlide[] = []) => slides.flatMap((slide) => lyricWords(slide.text).map((word) => ({ word, slide })))

// Slides that exist in the song but not in the layout on screen, such as a verse left out
// of tonight's arrangement that the band sings anyway.
export function slidesOnlyIn(layouts: LyricSlide[][], shown: LyricSlide[]): LyricSlide[] {
    const seen = new Set(shown.map((slide) => plain(slide.text)))
    return layouts.flat().filter((slide) => {
        const text = plain(slide.text)
        if (!text || seen.has(text)) return false
        seen.add(text)
        return true
    })
}

// Says which slide the singing needs next, early enough to be useful, or nothing when the
// right words are already up. The song itself is certain here: the operator put it on.
export class SlideHinter {
    private song: HintSong | null = null
    private words: SongWord[] = []
    private others: SongWord[] = []
    private left: { song: HintSong; others: SongWord[]; at: number } | null = null
    private waiting = { text: "", count: 0 }
    private clock = 0

    setSong(song: HintSong | null) {
        if (song?.id !== this.song?.id) {
            // A song without its missing verse is often left while the band still sings it.
            if (this.song && this.others.length) this.left = { song: this.song, others: this.others, at: this.clock }
            if (song?.id === this.left?.song.id) this.left = null
        }
        this.song = song
        this.words = songWords(song?.slides)
        this.others = songWords(song?.others)
    }

    // nowMs: the audio clock when the operator sees the answer
    receive(heard: HeardWord[], nowMs: number): SlideHint | null {
        if (nowMs < this.clock) this.left = null // the microphone was restarted
        this.clock = nowMs
        const query = heard.flatMap(({ text, atMs }) => lyricWords(text).map((word) => ({ word, atMs }))).slice(-HEARD_WORDS)
        if (query.length < 3) return null
        const spoken = query.map(({ word }) => word)

        const here = align(spoken, this.words, (slide) => this.jumpCost(slide.index - this.song!.index))
        const missing = this.missingSlide(spoken, here?.raw || 0)
        if (missing) return this.hint(missing.song, missing.slide, true)
        if (!this.song || !here || here.raw < MIN_MATCH) return null

        const first = query[0].atMs,
            last = query[query.length - 1].atMs
        const pace = last > first ? (query.length - 1) / (last - first) : 0
        const lead = Math.min(MAX_LEAD_WORDS, Math.round(pace * Math.max(0, nowMs - last + REACT_MS)))
        const ahead = this.words[Math.min(this.words.length - 1, here.position + lead)].slide
        // never look past the next slide: the band may repeat this one instead
        const next = this.next(this.words[here.position].slide.index)
        return this.hint(this.song, next && next.index < ahead.index ? next : ahead, false)
    }

    private missingSlide(spoken: string[], explained: number) {
        if (this.left && this.clock - this.left.at > REMEMBER_MS) this.left = null
        const sources = [this.song && { song: this.song, others: this.others }, this.left]
        for (const source of sources) {
            const place = source && align(spoken, source.others, () => 0)
            if (place && place.raw >= OTHER_LAYOUT_MATCH && place.raw > explained + 2) return { song: source!.song, slide: source!.others[place.position].slide }
        }
        return null
    }
    private hint(song: HintSong, slide: LyricSlide, otherLayout: boolean): SlideHint | null {
        const text = plain(slide.text)
        const current = this.song?.slides.find(({ index }) => index === this.song!.index)
        if (!otherLayout && text === plain(current?.text || "")) {
            this.waiting = { text: "", count: 0 }
            return null
        }
        this.waiting = { text, count: this.waiting.text === text ? this.waiting.count + 1 : 1 }
        // The next slide is expected. Anything else has to be heard twice.
        const expected = !otherLayout && slide.index === this.next(song.index)?.index
        if (!expected && this.waiting.count < 2) return null
        return { showId: song.id, layoutId: slide.layoutId, index: slide.index, text: slide.text, otherLayout }
    }
    private next(index: number) {
        return this.song!.slides.find((slide) => slide.index > index && slide.text.trim())
    }
    // Songs move forward, and the operator is usually ahead of the singing rather than behind.
    private jumpCost(distance: number) {
        if (distance === 0 || distance === 1) return 0
        if (distance === -1) return 0.2
        return distance > 0 ? 1 + 0.25 * distance : 1 - 0.15 * distance
    }
}

// Shared leading characters: sung words are often misheard only at the end.
function similarity(a: string, b: string) {
    if (a === b) return 1
    const length = Math.max(a.length, b.length)
    let same = 0
    while (same < a.length && same < b.length && a[same] === b[same]) same++
    return length > 3 && same / length >= 0.6 ? 0.6 : 0
}

// Where the last words heard fall in the lyrics, allowing for missed and misheard words.
function align(heard: string[], words: SongWord[], cost: (slide: LyricSlide) => number) {
    const best = { position: -1, value: 0, raw: 0 }
    let previous = new Array(words.length + 1).fill(0)
    heard.forEach((word, i) => {
        const row = new Array(words.length + 1).fill(0)
        for (let j = 1; j <= words.length; j++) {
            const match = similarity(word, words[j - 1].word)
            row[j] = Math.max(0, previous[j - 1] + (match || -MISS), previous[j] - GAP, row[j - 1] - GAP)
            if (!match) continue
            // later words say more about where the singer is now
            const value = row[j] - (heard.length - 1 - i) * 0.25 - cost(words[j - 1].slide)
            if (value > best.value) Object.assign(best, { value, raw: row[j], position: j - 1 })
        }
        previous = row
    })
    return best.position < 0 ? null : best
}
