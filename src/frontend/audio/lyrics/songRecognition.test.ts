import { describe, expect, it } from "vitest"
import { LyricIndex, lyricWords } from "./songRecognition"

const documents = [
    { id: "foundation", title: "Firm Foundation", text: "Christ is my firm foundation The rock on which I stand He won't He won't He won't fail" },
    { id: "paid", title: "I hear the Savior say", text: "I hear the Savior say Your strength indeed is small Child of weakness watch and pray Jesus paid it all All to Him I owe" },
    { id: "fall", title: "We Fall Down", text: "We fall down we lay our crowns at the feet of Jesus We cry holy holy holy is the Lamb" },
    { id: "noise", title: "Chord labels", text: "A E F G C D A E F G" },
    { id: "other", title: "Another song", text: "There is no one like you Open up my eyes in wonder" }
]
describe("live lyric retrieval", () => {
    it("retrieves songs using verified words and imperfect singing transcripts, without titles as hints", () => {
        const index = new LyricIndex(documents)
        expect(index.search("He won't He won't He won't")[0]?.id).toBe("foundation")
        expect(index.search("God's strength indeed is small child of we")[0]?.id).toBe("paid")
        expect(index.search("We cry Holy Holy Holy Mr Land")[0]?.id).toBe("fall")
    })
    it("abstains on generic single-word refrains, short input and runaway repetition", () => {
        const index = new LyricIndex(documents)
        expect(index.search("holy holy holy")).toEqual([])
        expect(index.search("the lamb")).toEqual([])
        expect(index.search("save us ".repeat(60))).toEqual([])
        expect(index.search("A E F A E F")).toEqual([])
    })
    it("preserves Unicode combining marks and searches native words without language-specific rules", () => {
        expect(lyricWords("യേശു നാഥാ")).toEqual(["യേശു", "നാഥാ"])
        const index = new LyricIndex([{ id: "ml", title: "Malayalam", text: "എന്റെ രക്ഷിതാവായ യേശു നാഥാ നീ എന്നും എന്റെ ആശ്രയം" }, documents[0]])
        expect(index.search("എന്റെ രക്ഷിതാവായ യേശു നാഥാ")[0]?.id).toBe("ml")
    })
    it("segments words without spaces and retains meaningful single-character words", () => {
        const index = new LyricIndex([{ id: "zh", title: "Native lyrics", text: "我们敬拜圣洁的主 你是我们的神" }, documents[0]])
        expect(index.search("我们敬拜圣洁的主")[0]?.id).toBe("zh")
        expect(lyricWords("神")).toEqual(["神"])
    })
    it("reports only text-bearing searchable documents and does not match by title", () => {
        const index = new LyricIndex([{ id: "media", title: "He won't He won't", text: "" }, { id: "title", title: "He won't He won't", text: "Wholly unrelated lyrics here" }, documents[0]])
        expect(index.size).toBe(2)
        expect(index.search("He won't He won't").map((c) => c.id)).not.toContain("title")
    })
})
