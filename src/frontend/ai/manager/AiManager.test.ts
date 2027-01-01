import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("../../audio/playbackPriority", async () => {
    const { writable } = await import("svelte/store")
    return { videoPlaybackPriority: writable(false) }
})
const h = vi.hoisted(() => ({ getCache: vi.fn(), log: vi.fn(), send: vi.fn(), onReady: null as any }))
vi.mock("../../audio/lyrics/songRecognitionController", () => ({ songRecognitionController: { setReading: vi.fn() } }))
vi.mock("../../IPC/main", () => ({ sendMain: h.send }))
vi.mock("../../components/actions/apiHelper", () => ({ startScripture: vi.fn() }))
vi.mock("../../components/helpers/output", () => ({ getFirstActiveOutput: vi.fn() }))
vi.mock("../../components/helpers/array", () => ({ keysToID: (data: any) => Object.entries(data).map(([id, value]: any) => ({ ...value, id })) }))
vi.mock("../../converters/bible", () => ({ setActiveScripture: vi.fn() }))
vi.mock("../../utils/common", () => ({ newToast: vi.fn() }))
vi.mock("../llm/llmManager", () => ({ getLLMManager: () => null }))
vi.mock("../scripture/BibleVersionDetector", () => ({ detectBibleVersion: async () => null }))
vi.mock("../scripture/BibleCacheManager", () => ({ BibleCacheManager: { getCache: h.getCache, preloadAllInBackground: (_ids: string[], onReady: any) => (h.onReady = onReady) } }))
vi.mock("../../training/events", () => ({ logTrainingEvent: h.log }))
vi.mock("../../stores", async () => {
    const { writable } = await import("svelte/store")
    return { ai: writable({}), aiSmartAction: writable(null), aiSuggestions: writable([]), outputs: writable({}), shows: writable({ song: { category: "song" } }), categories: writable({}), drawerTabsData: writable({ scripture: { activeSubTab: "bilingual" } }), scriptures: writable({ bilingual: { name: "NKJ + SMB", collection: { versions: ["english", "malayalam"] } }, english: { name: "NKJV" }, malayalam: { name: "SMB" } }) }
})
import { videoPlaybackPriority } from "../../audio/playbackPriority"
import { AiManager } from "./AiManager"
import { ai, aiSuggestions, drawerTabsData, outputs } from "../../stores"
import { get } from "svelte/store"
import { ReferenceDetector } from "../scripture/BibleSearchDetector"
import { buildBibleCache } from "../scripture/buildBibleCache"

const TEXT = ["The Lord reigns, He is clothed with majesty", "Your throne is established from of old", "The floods have lifted up their voice", "More than the sounds of many waters", "Your testimonies are fully confirmed"]
const books: any = ["Psalm", "John"].map((name, i) => ({ number: [19, 43][i], name, chapters: [3, 4].map((number) => ({ number, verses: TEXT.map((text, i) => ({ number: i + 1, text: `${text} ${name} ${number}` })) })) }))
books.push({ name: "Numbers", chapters: [{ number: 1, verses: Array.from({ length: 3000 }, (_, i) => ({ number: i + 1, text: "And it came to pass" })) }] }) // so that the words above are rare
const bible = async (findQuote: () => Promise<any> = async () => null) => Object.assign(new ReferenceDetector(await buildBibleCache({ books })), { findQuote })
const useBible = async () => {
    const both = await bible()
    h.getCache.mockImplementation(async () => both)
    h.onReady(both)
}
const show = (reference: string) => (outputs as any).set({ main: { enabled: true, active: true, out: { slide: { id: "temp", customDynamicValues: { scripture_reference_full: reference } } } } })
const suggested = () => get(aiSuggestions).map(({ content }) => content)

describe("scripture suggestions with bilingual collections", () => {
    afterEach(() => {
        ;(videoPlaybackPriority as any).set(false)
        vi.restoreAllMocks()
    })
    it("does not search scriptures while a video has priority", async () => {
        ;(videoPlaybackPriority as any).set(true)
        h.getCache.mockClear()
        await AiManager.processSTTChunk({ chunkWithOverlap: "John 3:16", newWordsCount: 2 })
        expect(h.getCache).not.toHaveBeenCalled()
    })
    it("discards a pending match even if the video finishes before the search does", async () => {
        let finish!: (match: any) => void
        const result = new Promise((resolve) => {
            finish = resolve
        })
        const waiting = await bible(() => result)
        h.getCache.mockImplementation(async () => waiting)
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        const searching = AiManager.processSTTChunk({ chunkWithOverlap: "many waters", newWordsCount: 2 })
        await new Promise((resolve) => setTimeout(resolve, 0))
        ;(videoPlaybackPriority as any).set(true)
        ;(videoPlaybackPriority as any).set(false)
        finish({ type: "scripture", content: "John 3:3", confidence: 98, scriptureMatchType: "content" })
        // Resolve both collection members with the same promise.
        await searching
        expect(publish).not.toHaveBeenCalled()
    })
    it("searches the local member Bibles and suggests a Malayalam content match while preserving the selected collection", async () => {
        const malayalamSearch = vi.fn(async () => ({ type: "scripture", content: "Ecclesiastes 3:11", confidence: 98, scriptureMatchType: "content" }))
        const bibles: any = { malayalam: await bible(malayalamSearch), english: await bible() }
        h.getCache.mockImplementation(async (id: string) => bibles[id] || null)
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        await AiManager.processSTTChunk({ chunkWithOverlap: "അവൻ സകലവും അതതിന്റെ സമയത്തു ഭംഗിയായി ചെയ്തു", newWordsCount: 7 })
        expect(malayalamSearch).toHaveBeenCalled()
        expect(h.getCache).not.toHaveBeenCalledWith("bilingual")
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ content: "Ecclesiastes 3:11", scriptureTranslation: "malayalam" }))
        expect(get(drawerTabsData).scripture.activeSubTab).toBe("bilingual")
    })
    it("ignores Bible phrases in lyrics while a song is on screen, but not a spoken reference", async () => {
        ;(outputs as any).set({ main: { enabled: true, active: true, out: { slide: { id: "song" } } } })
        const english = await bible(async () => ({ type: "scripture", content: "Psalm 146:1", confidence: 98, scriptureMatchType: "content" }))
        h.getCache.mockImplementation(async (id: string) => (id === "english" ? english : null))
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        await AiManager.processSTTChunk({ chunkWithOverlap: "praise the Lord O my soul", newWordsCount: 6 })
        expect(publish).not.toHaveBeenCalled()
        await AiManager.processSTTChunk({ chunkWithOverlap: "John 3:2", newWordsCount: 2 })
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ content: "John 3:2" }))
        ;(outputs as any).set({})
    })
    it("suggests a reference once while it is still being said, and replaces it as it becomes complete", async () => {
        ;(ai as any).set({ enabled: true, scripture: { confidence: "ask" } })
        aiSuggestions.set([])
        await useBible()
        await AiManager.findReference("John 4")
        await AiManager.findReference("John 4 verse 5")
        expect(suggested()).toEqual(["John 4:5"])
        aiSuggestions.set([])
        await AiManager.findReference("John 4 verse 5 says")
        await AiManager.findReference("John 4 verse 5 says John 4")
        expect(suggested()).toEqual([])
    })
    it("stops offering a verse by its words after it was passed up twice, until it is asked for or shown", () => {
        vi.useFakeTimers()
        vi.setSystemTime(Date.now() + 3600000)
        ;(ai as any).set({ enabled: true, scripture: { confidence: "ask" } })
        const offer = (scriptureMatchType?: "content") => {
            aiSuggestions.set([])
            vi.advanceTimersByTime(30000)
            AiManager.newMatch({ type: "scripture", content: "John 4:3", confidence: 85, scriptureMatchType })
            return suggested().length
        }
        expect([offer("content"), offer("content"), offer("content"), offer("content")]).toEqual([1, 1, 0, 0])
        expect([offer(), offer("content")]).toEqual([1, 1])
        expect([offer("content"), offer("content")]).toEqual([1, 0])
        show("John 4:2")
        expect(offer("content")).toBe(1)
        aiSuggestions.set([])
        ;(outputs as any).set({})
        vi.useRealTimers()
    })
    it("takes a verse to belong to the passage on screen, not to one suggested earlier", async () => {
        await useBible()
        await AiManager.findReference("then John 3 verse 4")
        aiSuggestions.set([])
        await new Promise((resolve) => setTimeout(resolve, 5))
        show("Psalm 4:1-2")
        await AiManager.findReference("we came for this one and that one")
        expect(suggested()).toEqual([])
        await AiManager.findReference("and in verse 5")
        expect(suggested()).toEqual(["Psalm 4:5"])
    })
    it("suggests the verse that is read next, but nothing that is on screen already", async () => {
        await useBible()
        aiSuggestions.set([])
        show("Psalm 3:1")
        await AiManager.findReference("the Lord reigns he is clothed")
        expect(suggested()).toEqual([])
        await AiManager.findReference("he is clothed with majesty your throne is established from")
        expect(suggested()).toEqual(["Psalm 3:2"])
        // the operator goes along, so the next one is wanted when this one ends
        show("Psalm 3:2")
        await AiManager.findReference("your throne is established")
        expect(suggested()).toEqual(["Psalm 3:3"])
        show("")
    })
    it("goes on to the end of what was asked for, and no further", async () => {
        await useBible()
        aiSuggestions.set([])
        await new Promise((resolve) => setTimeout(resolve, 5))
        await AiManager.findReference("please read John 4 verse 1 through 2")
        aiSuggestions.set([])
        show("John 4:1")
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(suggested()).toEqual(["John 4:2"])
        aiSuggestions.set([])
        show("John 4:2")
        await AiManager.findReference("your throne is established from of old John 4")
        expect(suggested()).toEqual([])
        show("")
    })
    it("listens closely while a reference is being said", async () => {
        await useBible()
        h.send.mockClear()
        await AiManager.findReference("and now we will sing together")
        expect(h.send).not.toHaveBeenCalled()
        await AiManager.findReference("let us turn to Psalms")
        expect(h.send).toHaveBeenCalledOnce()
    })
    it("finds what is read in a language that only a second model hears, in the Bible on screen", async () => {
        const verses = ["യഹോവ വാഴുന്നു അവൻ മഹിമ ധരിച്ചിരിക്കുന്നു", "നിന്റെ സിംഹാസനം പുരാതനമേ സ്ഥിരമായിരിക്കുന്നു", "നദികൾ ഉയർത്തുന്നു നദികൾ ശബ്ദം ഉയർത്തുന്നു", "സമുദ്രത്തിലെ വൻതിരകളുടെ മുഴക്കം", "നിന്റെ സാക്ഷ്യങ്ങൾ എത്രയും നിശ്ചയമുള്ളവ"]
        const inMalayalam = ["സങ്കീർത്തനങ്ങൾ", "യോഹന്നാൻ"].map((name, i) => ({ number: [19, 43][i], name, chapters: [3, 4].map((number) => ({ number, verses: verses.map((text, i) => ({ number: i + 1, text: `${text} ${name}` })) })) }))
        const findSound = vi.fn(async (_text: string, _near?: any): Promise<any> => ({ book: 19, chapter: 3, verse: 4, lastVerse: 4, left: 20, score: 40, likeness: 0.8 }))
        const malayalam = Object.assign(new ReferenceDetector(await buildBibleCache({ books: inMalayalam } as any)), { findQuote: async () => null, script: "malayalam", findSound })
        const english = Object.assign(await bible(), { script: "latin" })
        h.getCache.mockImplementation(async (id: string) => (id === "english" ? english : malayalam))
        ;(AiManager as any).readyBibles = []
        h.onReady(english)
        h.onReady(malayalam)
        aiSuggestions.set([])
        show("")

        await AiManager.said("നിന്റെ സിംഹാസനം പുരാതനമേ സ്ഥിരമായി")
        expect(suggested()).toEqual(["Psalm 3:4"])
        // the next one, when this one nearly ends
        aiSuggestions.set([])
        show("Psalm 3:4")
        await AiManager.said("നിന്റെ സിംഹാസനം പുരാതനമേ സ്ഥിരമായി")
        expect(suggested()).toEqual([])
        findSound.mockResolvedValue({ book: 19, chapter: 3, verse: 4, lastVerse: 4, left: 4, score: 44, likeness: 0.8 })
        await AiManager.said("സ്ഥിരമായിരിക്കുന്നു")
        expect(suggested()).toEqual(["Psalm 3:5"])
        // a reference counts for more than what it sounds like
        aiSuggestions.set([])
        await AiManager.said("യോഹന്നാൻ 4 ന്റെ 3")
        expect(suggested()).toEqual(["John 4:3"])
        // lyrics are full of verses
        aiSuggestions.set([])
        ;(outputs as any).set({ main: { enabled: true, active: true, out: { slide: { id: "song" } } } })
        await AiManager.said("നിന്റെ സിംഹാസനം")
        expect(suggested()).toEqual([])
        show("")
        ;(AiManager as any).readyBibles = []
    })
    it("only records suggestions in quiet mode", () => {
        aiSuggestions.set([])
        ;(ai as any).set({ enabled: true, quiet: true })
        AiManager.newMatch({
            type: "scripture",
            content: "John 3:16",
            confidence: 98
        } as any)
        expect(get(aiSuggestions)).toEqual([])
        expect(h.log).toHaveBeenCalledWith("scripture_suggestion", expect.objectContaining({ content: "John 3:16", visible: false }))
        ;(ai as any).set({})
    })
})
