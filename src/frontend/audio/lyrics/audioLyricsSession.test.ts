import { describe, expect, it } from "vitest"
import { AudioLyricsSession } from "./audioLyricsSession"
import { lyricSlides, matchLyricSlide } from "./lyricSlides"
const slide = (value: string, children: string[] = []) => ({ children, items: [{ type: "text", lines: [{ text: [{ value }] }] }] })
const show = { settings: { activeLayout: "main" }, slides: { verse: slide("We fall down we lay our crowns", ["child"]), child: slide("At the feet of Jesus"), chorus: slide("We cry holy holy holy is the lamb") }, layouts: { main: { slides: [{ id: "verse" }, { id: "chorus" }] }, alternate: { slides: [{ id: "chorus" }, { id: "verse" }] } } }
describe("audio lyric song and slide session", () => {
    it("expands children and respects the selected layout without changing native shows", () => {
        const original = JSON.stringify(show)
        expect(lyricSlides(show).map((s) => [s.id, s.index])).toEqual([
            ["verse", 0],
            ["child", 1],
            ["chorus", 2]
        ])
        expect(lyricSlides(show, "alternate")[0]).toMatchObject({ id: "chorus", index: 0, layoutId: "alternate" })
        expect(JSON.stringify(show)).toBe(original)
    })
    it("finds the lyric slide while distinguishing repeated-slide ambiguity", () => {
        const slides = lyricSlides(show)
        expect(matchLyricSlide("we cry holy holy holy is the lamb", slides)).toMatchObject({ id: "chorus", index: 2, ambiguous: false })
        const repeats = [...slides, { ...slides[2], index: 3 }]
        expect(matchLyricSlide("we cry holy holy holy is the lamb", repeats, 3)).toMatchObject({ index: 3, ambiguous: true, alternatives: [2, 3] })
    })
    it("uses audio time for evidence even if file processing is faster than real time", () => {
        const session = new AudioLyricsSession([{ id: "fall", title: "We Fall Down", text: "We fall down we lay our crowns At the feet of Jesus We cry holy holy holy is the lamb", slides: lyricSlides(show) }])
        const first = session.receive({ text: "We fall down we lay our crowns", endMs: 12000 })
        expect(first.candidates[0]).toMatchObject({ id: "fall", slide: { index: 0 } })
        const second = session.receive({ text: "We cry holy holy holy is the lamb", endMs: 24000 })
        expect(second.candidates[0]).toMatchObject({ id: "fall", slide: { index: 2 } })
        expect(second.evidence).toContain("We fall down")
        const afterGap = session.receive({ text: "unrelated spoken words", endMs: 90000 })
        expect(afterGap.evidence).not.toContain("We fall down")
    })
    it("does not retain an old slide for unrelated later content", () => {
        expect(matchLyricSlide("unrelated spoken words", lyricSlides(show))).toBeNull()
    })
})
