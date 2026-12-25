import { describe, expect, it } from "vitest"
import type { LyricSlide } from "./lyricSlides"
import { SlideHinter, slidesOnlyIn, type HintSong } from "./slideHint"

const slide = (index: number, text: string, layoutId = "short"): LyricSlide => ({ id: `${layoutId}${index}`, layoutId, index, text })
const river = "Down beside the river where the willows bend\nI will sing until the evening ends"
const chorus = "Hallelujah raise the morning song\nEvery valley join and sing along"
const harbour = "When the harbour lights are burning low\nThere is still a place that I can go"
const verse = "Seven lanterns hanging on the garden wall\nGrandfather whispered wait until they fall"
const slides = [slide(0, river), slide(1, chorus), slide(2, harbour)]
const song = (index: number, others: LyricSlide[] = []): HintSong => ({ id: "song", layoutId: "short", index, slides, others })
// sung at two words a second, ending at endMs
const sung = (text: string, endMs: number) => text.split(/\s+/).map((word, i, all) => ({ text: word, atMs: endMs - (all.length - 1 - i) * 500 }))

describe("slide hints", () => {
    it("stays quiet in the middle of the slide on screen", () => {
        const hinter = new SlideHinter()
        hinter.setSong(song(0))
        expect(hinter.receive(sung("Down beside the river where", 10000), 10000)).toBeNull()
    })
    it("points at the next slide while the last line is still being sung", () => {
        const hinter = new SlideHinter()
        hinter.setSong(song(0))
        expect(hinter.receive(sung("where the willows bend I will sing until", 10000), 12000)).toMatchObject({ showId: "song", layoutId: "short", index: 1, otherLayout: false })
    })
    it("needs to hear a jump twice", () => {
        const hinter = new SlideHinter()
        hinter.setSong(song(0))
        const words = "When the harbour lights are burning low There is"
        expect(hinter.receive(sung(words, 10000), 10000)).toBeNull()
        expect(hinter.receive(sung(words, 13000), 13000)).toMatchObject({ index: 2 })
    })
    it("offers a verse that only another arrangement has, also just after leaving the song", () => {
        const others = slidesOnlyIn([[slide(0, verse, "full"), slide(1, river, "full")]], slides)
        expect(others.map(({ text }) => text)).toEqual([verse])
        const hinter = new SlideHinter()
        hinter.setSong(song(1, others))
        const words = "Seven lanterns hanging on the garden wall Grandfather whispered"
        expect(hinter.receive(sung(words, 10000), 10000)).toBeNull()
        const hint = { showId: "song", layoutId: "full", index: 0, otherLayout: true }
        expect(hinter.receive(sung(words, 13000), 13000)).toMatchObject(hint)
        hinter.setSong({ id: "other", layoutId: "a", index: 0, slides: [slide(0, "Completely unrelated words about winter mornings", "a")] })
        expect(hinter.receive(sung(words, 16000), 16000)).toMatchObject(hint)
        expect(hinter.receive(sung(words, 16000 + 4 * 60000), 16000 + 4 * 60000)).toBeNull()
    })
})
