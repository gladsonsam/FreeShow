import { describe, expect, it, vi } from "vitest"
vi.mock("../../electron/ai/setup/models/pinnedModel", () => ({ pinnedModelSetup: vi.fn() }))
import { LANGUAGE_MODELS } from "../../electron/ai/setup/models/languageModels"
import { LANGUAGE_NAMES } from "./languageNames"
import { languageOption, modelsToDownload, planListening, SPEECH_MODELS, SPOKEN_LANGUAGES } from "./speechModels"

const INTEL = { languageModels: true, graphics: true }
const OTHER = { languageModels: true, graphics: false }
const OLD = { languageModels: false, graphics: false }

describe("which speech models to use", () => {
    it("takes one when it hears everything, and a second one only for what it cannot", () => {
        expect(planListening(["en"], INTEL)).toEqual({ engine: "parakeet", beside: "", unheard: [] })
        expect(planListening(["en"], OTHER)).toEqual({ engine: "nemotron", beside: "", unheard: [] })
        expect(planListening(["es", "en"], INTEL)).toEqual({ engine: "nemotron", beside: "", unheard: [] })
        expect(planListening(["ml", "en"], INTEL)).toEqual({ engine: "parakeet", beside: "koyal-ml", unheard: [] })
        expect(planListening(["ml"], INTEL)).toEqual({ engine: "koyal-ml", beside: "", unheard: [] })
    })
    it("hears most on any computer, and says what it cannot", () => {
        expect(planListening(["en", "ml"], OTHER)).toEqual({ engine: "nemotron", beside: "koyal-ml", unheard: [] })
        expect(planListening(["en", "ml"], OLD)).toEqual({ engine: "nemotron", beside: "omnilingual", unheard: [] })
        expect(planListening(["en", "sw", "yo"], INTEL)).toMatchObject({ beside: "omnilingual", unheard: [] })
        const hears = (language: string, languageModels: boolean) => SPEECH_MODELS.some((model) => model.id !== "lyrics-whisper" && model.languages.includes(language) && (languageModels || !model.needs64Bit))
        for (const language of SPOKEN_LANGUAGES) {
            for (const support of [INTEL, OTHER, OLD]) expect([language, planListening([language, "en"], support).unheard]).toEqual([language, hears(language, support.languageModels) ? [] : [language]])
        }
    })
    it("has a name for every language", () => {
        expect(SPOKEN_LANGUAGES.filter((code) => !LANGUAGE_NAMES.get(code)?.name)).toEqual([])
        expect(LANGUAGE_NAMES.get("ml")).toEqual({ name: "Malayalam", own: "മലയാളം" })
    })
    it("keeps the default when nothing was chosen", () => {
        expect(planListening([], INTEL)).toEqual({ engine: "nemotron", beside: "", unheard: [] })
    })
    it("can download every second model, and with Parakeet what makes it quick", () => {
        expect(
            SPEECH_MODELS.filter(({ beside }) => beside)
                .map(({ id }) => id)
                .sort()
        ).toEqual([...LANGUAGE_MODELS].sort())
        expect(modelsToDownload("parakeet", "koyal-ml").map(({ id }) => id)).toEqual(["parakeet", "koyal-ml", "quick-listening"])
    })
    it("tells a model the language only when there is one", () => {
        expect(languageOption("nemotron", ["de"])).toBe("de")
        expect(languageOption("nemotron", ["de", "ml"])).toBe("de")
        expect(languageOption("nemotron", ["de", "en"])).toBeUndefined()
    })
})
