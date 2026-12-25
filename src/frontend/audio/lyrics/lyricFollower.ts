import type { LyricSlide } from "./lyricSlides"
import type { HintSong, SlideHint } from "./slideHint"
import { lyricWords } from "./songRecognition"

// Follows the singer through the song on screen, letter by letter. The lyrics are known, so the
// sound only has to say where in them we are: every letter of the song has a probability of being
// the one sung now, and each new second of sound moves and sharpens those. See
// scripts/autoLyricsSongRecognition.md for how this was measured.

export interface HeardLetters {
    alphabet: string[] // the first is silence, the second a space
    costs: Uint8Array // per 20 ms frame: how much less likely each letter was than the best, in steps of 0.05
}

const FRAMES_PER_SECOND = 50
const FIRST_MS = 2000 // sound from before a song was put up that may already be the song
const SETTLE = FRAMES_PER_SECOND // the newest second can still be heard differently
const TRUST = 0.5 // how far one frame is believed; neighbours repeat each other
const SURPRISE = 7 // a letter that was not heard at all costs this much
const TO_NEXT = 0.6 // share of slides that are followed by the next one
const TO_ANY = 0.03
const TO_SAME = 0.05
const TO_LINE = 0.0005
const TO_ANYWHERE = 0.000002
const TRUST_OPERATOR = 0.35 // a slide chosen by the operator during the song
const START_OF_SLIDE = 0.7 // singing starts at the top of a new slide, or else at one of its lines

const REACT_SECONDS = 2 // time to see the mark and press the key
const LETTERS_PER_SECOND = 13
const PACE_SECONDS = 14
const SURE_NEXT = 0.5
const SURE_OTHER = 0.7
const STAY = 0.25
const CLEAR = 0.6

const FEW_LETTERS = 3 // in a window: an instrumental part
const SOME_LETTERS = 6
const FITS = -1.2 // per letter heard: about -0.3 when these words are sung, -2 for talking or another song
const FITS_BARELY = -2.2
const UNHEARD = 6

const likelihood = Float64Array.from({ length: 256 }, (_, cost) => Math.exp(-TRUST * Math.min(SURPRISE, cost * 0.05)))
const plain = (text: string) => lyricWords(text).join(" ")

interface Slide extends LyricSlide {
    otherLayout: boolean
    plain: string
    first: number
    last: number // the letter after its last one
}

// The lyrics as one row of letters.
class LetterRow {
    slides: Slide[] = []
    letters: number[] = []
    slideOf: number[] = []
    lineStarts: number[] = []
    lineEnds: number[] = []
    repeats: boolean[] = [] // the same letter twice needs a pause between them
    constructor(song: HintSong, alphabet: string[]) {
        const ids = new Map(alphabet.map((letter, id) => [letter, id]))
        const add = (slide: LyricSlide, otherLayout: boolean) => {
            const first = this.letters.length
            for (const line of slide.text.split("\n")) {
                const start = this.letters.length
                for (const word of line
                    .normalize("NFKC")
                    .toLowerCase()
                    .replace(/’/g, "'")
                    .split(/[\s\-–—]+/)) {
                    const known = [...word].map((letter) => ids.get(letter)).filter((id): id is number => id !== undefined && id > 1)
                    if (known.length) this.letters.push(...known, 1)
                }
                if (this.letters.length === start) continue
                this.lineStarts.push(start)
                this.lineEnds.push(this.letters.length - 1)
            }
            if (this.letters.length === first) return
            for (let i = first; i < this.letters.length; i++) this.slideOf.push(this.slides.length)
            this.slides.push({ ...slide, otherLayout, plain: plain(slide.text), first, last: this.letters.length })
        }
        song.slides.forEach((slide) => add(slide, false))
        song.others?.forEach((slide) => add(slide, true))
        this.repeats = this.letters.map((letter, i) => i > 0 && letter === this.letters[i - 1])
    }
}

interface Place {
    sung: Float64Array // on this letter
    after: Float64Array // in the pause after it
    waiting: Float64Array | null // about to start with this letter
}

export class LyricFollower {
    private song: HintSong | null = null
    private key = ""
    private row: LetterRow | null = null
    private place: Place | null = null
    private pending: { fresh: boolean } | null = null
    private heardMs = 0
    private trail: { ms: number; letter: number }[] = []
    private repeated = { text: "", count: 0 }
    private marked: Slide | null = null
    private weights = new Map<string, number>()

    setSong(song: HintSong | null) {
        const key = song ? JSON.stringify([song.id, song.layoutId, song.slides.map(({ text }) => text), song.others?.map(({ text }) => text)]) : ""
        const fresh = key !== this.key
        this.song = song
        this.key = key
        if (fresh) this.row = null
        this.pending = song && { fresh: fresh || !!this.pending?.fresh }
    }

    // nowMs: the audio clock when the operator sees the answer
    receive({ alphabet, costs }: HeardLetters, endMs: number, nowMs: number): SlideHint | null {
        if (!this.song) return null
        if (endMs < this.heardMs) {
            this.pending = { fresh: true } // the microphone was restarted
            this.heardMs = 0
        }
        this.row ||= new LetterRow(this.song, alphabet)
        const { row } = this
        if (!row.letters.length) return null
        if (this.pending) this.moveTo(this.song.index, this.pending.fresh || !this.place)
        if (this.pending?.fresh) this.heardMs = Math.max(this.heardMs, endMs - FIRST_MS)
        this.pending = null

        const frames = costs.length / alphabet.length
        const settled = Math.max(0, frames - SETTLE)
        const isNew = Math.min(settled, Math.round(((endMs - this.heardMs) / 1000) * FRAMES_PER_SECOND))
        this.heardMs = endMs
        const letters = countLetters(costs, alphabet.length)
        let now = this.place!
        if (letters >= FEW_LETTERS) {
            this.place = this.advance(this.place!, costs, alphabet.length, settled - isNew, settled)
            now = this.advance(this.place, costs, alphabet.length, settled, frames)
        }
        const fit = letters < SOME_LETTERS ? 0 : bestFit(row, costs, alphabet.length) / letters
        const slide = this.needed(now, letters, fit, endMs, nowMs)
        return slide && { showId: this.song.id, layoutId: slide.layoutId, index: slide.index, text: slide.text, otherLayout: slide.otherLayout }
    }

    // The operator is usually right, so the singing is expected there, but not certainly.
    private moveTo(index: number, fresh: boolean) {
        const row = this.row!
        const size = row.letters.length
        if (fresh || !this.place) {
            this.place = { sung: new Float64Array(size), after: new Float64Array(size), waiting: null }
            this.trail = []
            this.repeated = { text: "", count: 0 }
            this.marked = null
        }
        const slide = row.slides.find((slide) => !slide.otherLayout && slide.index === index)
        if (!slide) return
        const { place } = this
        const trust = fresh ? 1 : TRUST_OPERATOR
        let total = 0
        for (let i = 0; i < size; i++) total += place.sung[i] + place.after[i]
        for (let i = 0; i < size; i++) {
            place.sung[i] *= 1 - trust
            place.after[i] *= 1 - trust
        }
        const lines = row.lineStarts.filter((start) => start >= slide.first && start < slide.last)
        const waiting = new Float64Array(size)
        const share = trust * (fresh ? 1 : Math.max(total, 1e-9))
        for (const start of lines) waiting[start] += ((1 - START_OF_SLIDE) / lines.length) * share
        waiting[slide.first] += START_OF_SLIDE * share
        place.waiting = waiting
    }

    private advance(from: Place, costs: Uint8Array, width: number, start: number, end: number): Place {
        const row = this.row!
        const size = row.letters.length
        let sung = from.sung.slice(),
            after = from.after.slice(),
            into = new Float64Array(size)
        let waiting = from.waiting?.slice() || null
        for (let frame = start; frame < end; frame++) {
            const at = frame * width
            into[0] = 0
            for (let i = 1; i < size; i++) into[i] = after[i - 1] + (row.repeats[i] ? 0 : sung[i - 1])
            let ended = 0
            for (const { last } of row.slides) ended += sung[last - 1] + after[last - 1]
            let lines = 0
            for (const letter of row.lineEnds) lines += sung[letter] + after[letter]
            row.slides.forEach(({ first, last }, i) => {
                into[first] = into[first] * (i ? TO_NEXT : 1) + TO_ANY * ended + TO_SAME * (sung[last - 1] + after[last - 1])
            })
            for (const letter of row.lineStarts) into[letter] += TO_LINE * lines + TO_ANYWHERE
            const silent = likelihood[costs[at]]
            let total = 0,
                left = 0
            for (let i = 0; i < size; i++) {
                const next = (sung[i] + into[i] + (waiting ? waiting[i] : 0)) * likelihood[costs[at + row.letters[i]]]
                after[i] = (sung[i] + after[i]) * silent
                sung[i] = next
                total += next + after[i]
                if (waiting) left += waiting[i] *= silent
            }
            total = total + left || 1
            for (let i = 0; i < size; i++) {
                sung[i] /= total
                after[i] /= total
                if (waiting) waiting[i] /= total
            }
            if (left / total < 1e-6) waiting = null
        }
        return { sung, after, waiting }
    }

    private needed(place: Place, letters: number, fit: number, endMs: number, nowMs: number): Slide | null {
        const shown = this.row!.slides.find((slide) => !slide.otherLayout && slide.index === this.song!.index)
        const old = shown && this.marked && this.marked.plain !== shown.plain ? this.marked : null
        // Nothing is being sung: what was marked is still what comes next.
        if (letters < SOME_LETTERS) return old
        let slide: Slide | null = null
        if (fit >= FITS) slide = this.think(place, shown, endMs, nowMs)
        else this.repeated = { text: "", count: 0 }
        // A mark stays until something speaks against it, so that it does not blink.
        if (!slide && old && fit >= FITS_BARELY) {
            const against = this.weights.get(shown!.plain) || 0
            if (fit < FITS || ((this.weights.get(old.plain) || 0) >= STAY && against < CLEAR)) slide = old
        }
        this.marked = slide
        return slide
    }
    private think(place: Place, shown: Slide | undefined, endMs: number, nowMs: number): Slide | null {
        const { slides, slideOf } = this.row!
        const total = place.sung.map((value, i) => value + place.after[i])
        const ahead = this.pace(endMs, total) * (REACT_SECONDS + Math.max(0, nowMs - endMs) / 1000)
        const perSlide = new Array(slides.length).fill(0)
        total.forEach((value, i) => {
            const current = slideOf[i]
            const next = slides[current + 1]
            // never look past the next slide: the band may repeat this one instead
            const leaving = next && next.otherLayout === slides[current].otherLayout && i + ahead >= slides[current].last
            perSlide[leaving ? current + 1 : current] += value
        })
        // the same words on two slides are one answer
        this.weights = new Map()
        slides.forEach((slide, i) => this.weights.set(slide.plain, (this.weights.get(slide.plain) || 0) + perSlide[i]))
        if (shown && place.waiting) this.weights.set(shown.plain, this.weights.get(shown.plain)! + place.waiting.reduce((a, b) => a + b, 0))

        const [text, weight] = [...this.weights].reduce((best, entry) => (entry[1] > best[1] ? entry : best))
        if (text === shown?.plain) {
            this.repeated = { text: "", count: 0 }
            return null
        }
        this.repeated = { text, count: this.repeated.text === text ? this.repeated.count + 1 : 1 }
        // The next slide is expected. Anything else has to be clearer, and heard twice.
        const next = shown && slides[slides.indexOf(shown) + 1]
        const sure = (next?.plain === text && weight > SURE_NEXT) || (weight > SURE_OTHER && this.repeated.count > 1)
        if (!sure) return null
        return slides.reduce<Slide | null>((best, slide, i) => (slide.plain === text && (!best || perSlide[i] > perSlide[slides.indexOf(best)]) ? slide : best), null)
    }
    // Letters sung per second lately, leaning on a usual pace while little has been heard.
    private pace(ms: number, total: Float64Array) {
        let letter = 0
        total.forEach((value, i) => value > total[letter] && (letter = i))
        this.trail = [...this.trail.filter((point) => ms - point.ms < PACE_SECONDS * 1000), { ms, letter }]
        const steps = this.trail.slice(1).flatMap((point, i) => {
            const seconds = (point.ms - this.trail[i].ms) / 1000
            const distance = point.letter - this.trail[i].letter
            return distance > 2 && distance < 25 * seconds ? [distance / seconds] : []
        })
        return (steps.reduce((a, b) => a + b, 0) + 3 * LETTERS_PER_SECOND) / (steps.length + 3)
    }
}

function countLetters(costs: Uint8Array, width: number) {
    let count = 0,
        before = -1
    for (let start = 0; start < costs.length; start += width) {
        let best = 0
        while (best < width - 1 && costs[start + best]) best++
        if (best > 1 && best !== before) count++
        before = best
    }
    return count
}

// The best way to explain everything heard in this window as a run of the lyrics.
function bestFit({ letters, repeats }: LetterRow, costs: Uint8Array, width: number) {
    const size = letters.length
    const cost = (index: number) => -Math.min(UNHEARD, costs[index] * 0.05)
    let sung = Float64Array.from(letters, (letter) => cost(letter)),
        after = new Float64Array(size).fill(cost(0)),
        next = new Float64Array(size),
        nextAfter = new Float64Array(size)
    for (let start = width; start < costs.length; start += width) {
        const silent = cost(start)
        for (let i = 0; i < size; i++) {
            let best = sung[i]
            if (i && after[i - 1] > best) best = after[i - 1]
            if (i && !repeats[i] && sung[i - 1] > best) best = sung[i - 1]
            next[i] = best + cost(start + letters[i])
            nextAfter[i] = Math.max(sung[i], after[i]) + silent
        }
        ;[sung, next] = [next, sung]
        ;[after, nextAfter] = [nextAfter, after]
    }
    let best = -Infinity
    for (let i = 0; i < size; i++) best = Math.max(best, sung[i], after[i])
    return best
}
