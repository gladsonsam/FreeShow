import type { LyricSlide } from "./lyricSlides"
import { lyricWords } from "./songRecognition"

export interface FollowedSlide {
    index: number
    heardIndex: number // slide of the last word heard, before looking ahead
    score: number
}

const HEARD_WORDS = 24
const GAP = 0.6
const MISS = 0.7

// Shared leading characters: sung words are often misheard only at the end.
function similarity(a: string, b: string) {
    if (a === b) return 1
    const length = Math.max(a.length, b.length)
    let same = 0
    while (same < a.length && same < b.length && a[same] === b[same]) same++
    return length > 3 && same / length >= 0.6 ? 0.6 : 0
}

// Finds where in a known song the singing has got to. The song is already certain here
// (it is on screen), so weak words that could never identify a song are still useful.
export class SlideFollower {
    private words: { word: string; slide: number }[] = []
    private slides: LyricSlide[] = []
    setSong(slides: LyricSlide[]) {
        this.slides = slides
        this.words = slides.flatMap((slide) => lyricWords(slide.text).map((word) => ({ word, slide: slide.index })))
    }
    // leadWords: how many words will have been sung by the time this result is seen
    locate(heard: string[], currentIndex: number, leadWords = 0): FollowedSlide | null {
        const query = heard.slice(-HEARD_WORDS)
        if (query.length < 3 || !this.words.length) return null

        const best = { value: 0, raw: 0, position: -1 }
        let previous = new Array(this.words.length + 1).fill(0)
        query.forEach((word, i) => {
            const row = new Array(this.words.length + 1).fill(0)
            for (let j = 1; j <= this.words.length; j++) {
                const match = similarity(word, this.words[j - 1].word)
                row[j] = Math.max(0, previous[j - 1] + (match || -MISS), previous[j] - GAP, row[j - 1] - GAP)
                if (!match) continue
                // later words say more about where the singer is now
                const value = row[j] - (query.length - 1 - i) * 0.25 - this.jumpCost(this.words[j - 1].slide - currentIndex)
                if (value > best.value) Object.assign(best, { value, raw: row[j], position: j - 1 })
            }
            previous = row
        })
        if (best.position < 0 || best.raw < 2.5) return null

        const heardIndex = this.words[best.position].slide
        const ahead = Math.min(this.words.length - 1, best.position + Math.round(leadWords))
        // never look past the next slide: the band may repeat this one instead
        const index = Math.min(this.nextIndex(heardIndex), this.words[ahead].slide)
        return { index, heardIndex, score: best.raw / query.length }
    }
    private nextIndex(index: number) {
        return this.slides.find((slide) => slide.index > index && slide.text.trim())?.index ?? index
    }
    // Songs move forward. Going back (a repeated chorus) or skipping ahead needs more evidence.
    private jumpCost(distance: number) {
        if (distance === 0 || distance === 1) return 0
        return distance > 0 ? 0.5 + 0.25 * distance : 1 + 0.15 * -distance
    }
}
