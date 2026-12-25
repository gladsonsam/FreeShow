import { describe, expect, it } from "vitest"
import { LyricFollower, type HeardLetters } from "./lyricFollower"
import type { HintSong } from "./slideHint"

const alphabet = ["<blank>", "|", "<unk>", "'", ..."abcdefghijklmnopqrstuvwxyz"]
const text = ["amazing grace how sweet the sound\nthat saved a wretch like me", "i once was lost but now am found\nwas blind but now i see", "twas grace that taught my heart to fear\nand grace my fears relieved"]
const other = "through many dangers toils and snares\ni have already come"
const slide = (words: string, index: number, layoutId = "a") => ({ id: `${layoutId}${index}`, layoutId, index, text: words })
const song = (index: number): HintSong => ({ id: "song", layoutId: "a", index, slides: text.map((words, i) => slide(words, i)), others: [slide(other, 0, "b")] })

// One letter every five frames, ten letters a second.
class Singer {
    private frames: number[] = []
    sing(words: string) {
        for (const letter of words.replace(/\s+/g, "|") + "|") this.frames.push(0, 0, alphabet.indexOf(letter), 0, 0)
    }
    rest(seconds: number) {
        for (let i = 0; i < seconds * 50; i++) this.frames.push(0)
    }
    get ms() {
        return this.frames.length * 20
    }
    window(endMs: number): HeardLetters {
        const heard = this.frames.slice(Math.max(0, endMs / 20 - 400), endMs / 20)
        const costs = new Uint8Array(heard.length * alphabet.length).fill(255)
        heard.forEach((letter, frame) => (costs[frame * alphabet.length + letter] = 0))
        return { alphabet, costs }
    }
}
function listen(follower: LyricFollower, singer: Singer, from = 4000) {
    const marks: { ms: number; index: number; otherLayout: boolean }[] = []
    for (let ms = from; ms <= singer.ms; ms += 2000) {
        const hint = follower.receive(singer.window(ms), ms, ms + 1000)
        if (hint) marks.push({ ms, index: hint.index, otherLayout: hint.otherLayout })
    }
    return marks
}

describe("following the lyrics on screen", () => {
    it("marks the next slide while the last line is sung, not before", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(0))
        singer.sing(text[0])
        const marks = listen(follower, singer)
        expect(marks.length).toBeGreaterThan(0)
        expect(marks.every(({ index, otherLayout }) => index === 1 && !otherLayout)).toBe(true)
        expect(singer.ms - marks[0].ms).toBeLessThan(5000)
    })
    it("stays quiet when the operator has moved on in time", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(0))
        singer.sing(text[0])
        listen(follower, singer)
        follower.setSong(song(1))
        const before = singer.ms
        singer.sing("i once was lost")
        expect(listen(follower, singer, before + 500)).toEqual([])
    })
    it("finds the right slide when the wrong one is up", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(0))
        singer.sing(text[2])
        singer.sing(text[2])
        expect(listen(follower, singer).pop()).toMatchObject({ index: 2, otherLayout: false })
    })
    it("finds a verse that only another arrangement has", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(1))
        singer.sing(other)
        singer.sing(other)
        expect(listen(follower, singer).pop()).toMatchObject({ index: 0, otherLayout: true })
    })
    it("marks nothing while somebody talks with a song still up", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(0))
        singer.sing("good evening everybody please take your seats we have a full program tonight and some visitors from the city so let us give them a very warm welcome before we begin")
        expect(listen(follower, singer)).toEqual([])
    })
    it("keeps the mark while the band plays on alone", () => {
        const follower = new LyricFollower()
        const singer = new Singer()
        follower.setSong(song(0))
        singer.sing(text[0])
        singer.rest(12)
        const marks = listen(follower, singer)
        expect(marks[marks.length - 1]).toMatchObject({ ms: Math.floor(singer.ms / 2000) * 2000, index: 1 })
    })
    it("copes with a song that has no words", () => {
        const follower = new LyricFollower()
        follower.setSong({ id: "song", layoutId: "a", index: 0, slides: [slide("", 0), slide("♪", 1)] })
        const singer = new Singer()
        singer.sing(text[0])
        expect(listen(follower, singer)).toEqual([])
    })
})
