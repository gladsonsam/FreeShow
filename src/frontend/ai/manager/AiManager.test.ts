import { describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ getCache: vi.fn() }))
vi.mock("../../components/actions/apiHelper", () => ({ startScripture: vi.fn() }))
vi.mock("../../components/helpers/output", () => ({ getFirstActiveOutput: vi.fn() }))
vi.mock("../../components/helpers/array", () => ({ keysToID: (data: any) => Object.entries(data).map(([id, value]: any) => ({ ...value, id })) }))
vi.mock("../../converters/bible", () => ({ setActiveScripture: vi.fn() }))
vi.mock("../../utils/common", () => ({ newToast: vi.fn() }))
vi.mock("../llm/llmManager", () => ({ getLLMManager: () => null }))
vi.mock("../scripture/BibleVersionDetector", () => ({ detectBibleVersion: async () => null }))
vi.mock("../scripture/BibleCacheManager", () => ({ BibleCacheManager: { getCache: h.getCache, preloadAllInBackground: vi.fn() } }))
vi.mock("../../stores", async () => {
    const { writable } = await import("svelte/store")
    return { ai: writable({}), aiSmartAction: writable(null), aiSuggestions: writable([]), outputs: writable({}), drawerTabsData: writable({ scripture: { activeSubTab: "bilingual" } }), scriptures: writable({ bilingual: { name: "NKJ + SMB", collection: { versions: ["english", "malayalam"] } }, english: { name: "NKJV" }, malayalam: { name: "SMB" } }) }
})
import { AiManager } from "./AiManager"
import { drawerTabsData } from "../../stores"
import { get } from "svelte/store"
describe("scripture suggestions with bilingual collections", () => {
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
})
