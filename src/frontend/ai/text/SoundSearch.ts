// Finds which text is being read or sung by its sound, when words cannot be compared: most languages
// write and say them in more ways than one, and a speech model misses letters rather than words.
import { scriptOf, soundOf, type Script } from "./sound"

export interface SoundText {
    /** Read one after the other, such as the verses of a chapter. */
    parts: string[]
}
export interface SoundMatch {
    text: number
    part: number // the last one that was heard
    left: number // of that part, in letters of an Indian script
    likeness: number // 0-1, of what was heard of it
    heard: number // letters that fit
    score: number
}

const BUCKETS = 1 << 18
const SHORTLIST = 24
const LENGTH_NORM = 400 // a long text has some of everything

// A letter that fits is worth one. Above two thirds alike, more of it makes the score higher.
const MISSED = 1.25
const MAX_HEARD = 130 // about eight seconds of speech
const MIN_HEARD = 20
const MIN_LIKENESS = 0.72
const MIN_SCORE = 24 // tried on seventeen languages: ordinary text stays below it
const MIN_PART = 10 // letters of the next part, before it counts as begun

export class SoundSearch {
    readonly script: Script | null
    private sounds: Uint16Array = new Uint16Array()
    private starts: number[] = [0] // of every part in the sounds
    private textOf: number[] = [] // for every part
    private firstPart: number[] = [] // of every text
    private offsets = new Uint32Array(BUCKETS + 1)
    private postings = new Uint32Array()
    private rarity = new Float32Array(BUCKETS)
    private norms = new Float32Array()

    constructor(
        texts: SoundText[],
        script = scriptOf(
            texts
                .slice(0, 20)
                .flatMap(({ parts }) => parts.slice(0, 5))
                .join(" ")
        )
    ) {
        this.script = script
        if (!script) return

        const sounds: string[] = []
        texts.forEach(({ parts }, text) => {
            this.firstPart.push(sounds.length)
            for (const part of parts) {
                const sound = soundOf(part, script)
                this.textOf.push(text)
                this.starts.push(this.starts[sounds.length] + sound.length)
                sounds.push(sound)
            }
        })
        this.firstPart.push(sounds.length)
        this.sounds = encode(sounds.join(""))

        // where each group of letters is found, in one array
        for (const sound of sounds) this.grams(encode(sound), (bucket) => this.offsets[bucket + 1]++)
        for (let i = 0; i < BUCKETS; i++) {
            const count = this.offsets[i + 1]
            if (count) this.rarity[i] = Math.log(1 + sounds.length / count)
            this.offsets[i + 1] += this.offsets[i]
        }
        this.postings = new Uint32Array(this.offsets[BUCKETS])
        this.norms = new Float32Array(sounds.length)
        const next = this.offsets.slice()
        sounds.forEach((sound, part) => {
            let weight = 0
            this.grams(encode(sound), (bucket) => {
                this.postings[next[bucket]++] = part
                weight += this.rarity[bucket] ** 2
            })
            this.norms[part] = Math.sqrt(weight + LENGTH_NORM)
        })
    }

    /** @param prefer how much likelier a text is than others, such as the chapter at hand */
    find(said: string, prefer: (text: number) => number = () => 1): SoundMatch | null {
        const enough = MIN_HEARD / (this.script?.weight || 1)
        let best: SoundMatch | null = null
        for (const match of this.findAll(said)) {
            if (match.heard < enough || match.likeness < MIN_LIKENESS) continue
            match.score *= prefer(match.text)
            if (match.score < MIN_SCORE) continue
            if (!best || match.score > best.score) best = match
        }
        return best
    }

    /** The texts that fit what was heard best, however little that is. */
    findAll(said: string): SoundMatch[] {
        const { script } = this
        if (!script) return []
        const heard = encode(soundOf(said, script)).subarray(-Math.round(MAX_HEARD / script.weight))
        return this.shortlist(heard).flatMap(([from, to]) => {
            const match = this.align(heard, from, to)
            return match ? [{ ...match, score: match.score * script.weight, left: match.left * script.weight }] : []
        })
    }

    private seen = new Uint32Array()
    private seenIn = 0
    // every group of letters in a sound, once
    private grams(sound: Uint16Array, each: (bucket: number) => void) {
        const { gram } = this.script!
        if (!this.seen.length) this.seen = new Uint32Array(BUCKETS)
        const now = ++this.seenIn
        for (let i = 0; i + gram <= sound.length; i++) {
            let hash = 0
            for (let j = i; j < i + gram; j++) hash = (Math.imul(hash, 31) + sound[j]) | 0
            const bucket = (Math.imul(hash, 0x9e3779b1) >>> 14) % BUCKETS
            if (this.seen[bucket] === now) continue
            this.seen[bucket] = now
            each(bucket)
        }
    }

    // Parts that share the rarest groups of letters, each with those around it: what was heard can
    // begin in one and end in the next.
    private shortlist(heard: Uint16Array): [number, number][] {
        const scores = new Map<number, number>()
        this.grams(heard, (bucket) => {
            const weight = this.rarity[bucket] ** 2
            for (let i = this.offsets[bucket]; i < this.offsets[bucket + 1]; i++) scores.set(this.postings[i], (scores.get(this.postings[i]) || 0) + weight)
        })
        const top = [...scores]
            .map(([part, score]): [number, number] => [part, score / this.norms[part]])
            .sort((a, b) => b[1] - a[1])
            .slice(0, SHORTLIST)

        const ranges: [number, number][] = []
        for (const [part] of top) {
            if (ranges.some(([from, to]) => part > from && part < to - 1)) continue
            const text = this.textOf[part]
            ranges.push([Math.max(this.firstPart[text], part - 1), Math.min(this.firstPart[text + 1], part + 2)])
        }
        return ranges
    }

    // The stretch of what was heard that fits a stretch of these parts best. Talk before and after
    // the reading is left out.
    private align(heard: Uint16Array, from: number, to: number): SoundMatch | null {
        const begin = this.starts[from]
        const text = this.sounds.subarray(begin, this.starts[to])
        const size = heard.length + 1
        let scores = new Float32Array(size)
        let fits = new Uint16Array(size) // letters that fit so far
        let missed = new Uint16Array(size)
        let above = new Float32Array(size)
        let fitsAbove = new Uint16Array(size)
        let missedAbove = new Uint16Array(size)
        let score = 0
        let fit = 0
        let miss = 0
        let end = 0

        for (let i = 1; i <= text.length; i++) {
            ;[scores, above, fits, fitsAbove, missed, missedAbove] = [above, scores, fitsAbove, fits, missedAbove, missed]
            for (let j = 1; j < size; j++) {
                let best = 0
                let bestFit = 0
                let bestMiss = 0
                if (text[i - 1] === heard[j - 1]) {
                    best = above[j - 1] + 1
                    bestFit = fitsAbove[j - 1] + 1
                    bestMiss = missedAbove[j - 1]
                }
                const skipped = above[j] - MISSED
                if (skipped > best) {
                    best = skipped
                    bestFit = fitsAbove[j]
                    bestMiss = missedAbove[j] + 1
                }
                const added = scores[j - 1] - MISSED
                if (added > best) {
                    best = added
                    bestFit = fits[j - 1]
                    bestMiss = missed[j - 1] + 1
                }
                scores[j] = best
                fits[j] = bestFit
                missed[j] = bestMiss
                if (best > score) {
                    score = best
                    fit = bestFit
                    miss = bestMiss
                    end = i
                }
            }
        }
        if (!fit) return null

        let part = from
        while (part < to - 1 && begin + end > this.starts[part + 1]) part++
        // a few letters of the next one can be chance
        if (part > from && begin + end - this.starts[part] < MIN_PART / this.script!.weight && fit > MIN_PART) part--
        return {
            text: this.textOf[part],
            part: part - this.firstPart[this.textOf[part]],
            left: Math.max(0, this.starts[part + 1] - begin - end),
            likeness: (2 * fit) / (2 * fit + miss),
            heard: fit,
            score
        }
    }
}

function encode(text: string): Uint16Array {
    const codes = new Uint16Array(text.length)
    for (let i = 0; i < text.length; i++) codes[i] = text.charCodeAt(i)
    return codes
}
