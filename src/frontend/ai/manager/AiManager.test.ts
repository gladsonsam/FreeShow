import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("../../audio/playbackPriority", async () => {
    const { writable } = await import("svelte/store")
    return { videoPlaybackPriority: writable(false) }
})
const h = vi.hoisted(() => ({ getCache: vi.fn(), log: vi.fn() }))
vi.mock("../../components/actions/apiHelper", () => ({ startScripture: vi.fn() }))
vi.mock("../../components/helpers/output", () => ({ getFirstActiveOutput: vi.fn() }))
vi.mock("../../components/helpers/array", () => ({ keysToID: (data: any) => Object.entries(data).map(([id, value]: any) => ({ ...value, id })) }))
vi.mock("../../converters/bible", () => ({ setActiveScripture: vi.fn() }))
vi.mock("../../utils/common", () => ({ newToast: vi.fn() }))
vi.mock("../llm/llmManager", () => ({ getLLMManager: () => null }))
vi.mock("../scripture/BibleVersionDetector", () => ({ detectBibleVersion: async () => null }))
vi.mock("../scripture/BibleCacheManager", () => ({ BibleCacheManager: { getCache: h.getCache, preloadAllInBackground: vi.fn() } }))
vi.mock("../../training/events", () => ({ logTrainingEvent: h.log }))
vi.mock("../../stores", async () => {
    const { writable } = await import("svelte/store")
    return { ai: writable({}), aiSmartAction: writable(null), aiSuggestions: writable([]), outputs: writable({}), shows: writable({ song: { category: "song" } }), categories: writable({}), drawerTabsData: writable({ scripture: { activeSubTab: "bilingual" } }), scriptures: writable({ bilingual: { name: "NKJ + SMB", collection: { versions: ["english", "malayalam"] } }, english: { name: "NKJV" }, malayalam: { name: "SMB" } }) }
})
import { videoPlaybackPriority } from "../../audio/playbackPriority"
import { AiManager } from "./AiManager"
import { ai, aiSuggestions, drawerTabsData, outputs } from "../../stores"
import { get } from "svelte/store"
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
        h.getCache.mockImplementation(async () => ({ search: () => result }))
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        const searching = AiManager.processSTTChunk({ chunkWithOverlap: "John 3:16", newWordsCount: 2 })
        await new Promise((resolve) => setTimeout(resolve, 0))
        ;(videoPlaybackPriority as any).set(true)
        ;(videoPlaybackPriority as any).set(false)
        finish({ type: "scripture", content: "John 3:16", confidence: 98 })
        // Resolve both collection members with the same promise.
        await searching
        expect(publish).not.toHaveBeenCalled()
    })
    it("searches the local member Bibles and suggests a Malayalam content match while preserving the selected collection", async () => {
        const malayalamSearch = vi.fn(async () => ({ type: "scripture", content: "Ecclesiastes 3:11", confidence: 98, scriptureMatchType: "content" }))
        h.getCache.mockImplementation(async (id: string) => (id === "malayalam" ? { search: malayalamSearch } : id === "english" ? { search: async () => null } : null))
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        await AiManager.processSTTChunk({ chunkWithOverlap: "അവൻ സകലവും അതതിന്റെ സമയത്തു ഭംഗിയായി ചെയ്തു", newWordsCount: 7 })
        expect(malayalamSearch).toHaveBeenCalled()
        expect(h.getCache).not.toHaveBeenCalledWith("bilingual")
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ content: "Ecclesiastes 3:11", scriptureTranslation: "malayalam" }))
        expect(get(drawerTabsData).scripture.activeSubTab).toBe("bilingual")
    })
    it("ignores Bible phrases in lyrics while a song is on screen, but not a spoken reference", async () => {
        ;(outputs as any).set({ main: { enabled: true, active: true, out: { slide: { id: "song" } } } })
        let match: any = { type: "scripture", content: "Psalm 146:1", confidence: 98, scriptureMatchType: "content" }
        h.getCache.mockImplementation(async (id: string) => (id === "english" ? { search: async () => match } : null))
        const publish = vi.spyOn(AiManager, "newMatch").mockImplementation(() => {})
        await AiManager.processSTTChunk({ chunkWithOverlap: "praise the Lord O my soul", newWordsCount: 6 })
        expect(publish).not.toHaveBeenCalled()
        match = { type: "scripture", content: "John 3:16", confidence: 98 }
        await AiManager.processSTTChunk({ chunkWithOverlap: "John 3:16", newWordsCount: 2 })
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ content: "John 3:16" }))
        ;(outputs as any).set({})
    })
    it("suggests a reference once while it is still being said, and replaces it as it becomes complete", async () => {
        ;(ai as any).set({ enabled: true, scripture: { confidence: "ask" } })
        aiSuggestions.set([])
        let content = "John 4:1"
        const search = vi.fn(async (..._: any[]) => ({ type: "scripture", content, confidence: content === "John 4:1" ? 75 : 98 }))
        h.getCache.mockImplementation(async () => ({ search }))
        await AiManager.findReference("John 4")
        expect(search.mock.calls[0][3]).toBe(true) // references only
        content = "John 4:7"
        await AiManager.findReference("John 4 verse 7")
        const [first, ...others] = get(aiSuggestions)
        expect([first.content, others.length]).toEqual(["John 4:7", 0])
        aiSuggestions.set([])
        await AiManager.findReference("John 4 verse 7 says")
        content = "John 4:1"
        await AiManager.findReference("John 4 verse 7 says John 4")
        expect(get(aiSuggestions)).toEqual([])
    })
    it("only records suggestions in quiet mode", () => {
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
