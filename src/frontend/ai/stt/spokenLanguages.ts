import { get } from "svelte/store"
import { LANGUAGE_NAMES } from "../../../types/ai/languageNames"
import { modelsToDownload, planListening, speechModel, SPOKEN_LANGUAGES, type SpeechSupport } from "../../../types/ai/speechModels"
import { Main } from "../../../types/IPC/Main"
import { requestMain } from "../../IPC/main"
import { ai, language } from "../../stores"
import { AiManager } from "../manager/AiManager"

// The app has its own names for a few.
const locale = () => get(language).replace("_", "-").replace(/^ua\b/, "uk")
function nameIn(code: string, inLanguage: string): string {
    try {
        return new Intl.DisplayNames([inLanguage], { type: "language", fallback: "none" }).of(code) || ""
    } catch (_) {
        return ""
    }
}
// Chromium has the names of a few languages only, and answers in English for the rest.
export const languageName = (code: string) => nameIn(code, locale()) || LANGUAGE_NAMES.get(code)?.name || code
export const languageNames = (codes: string[]) => codes.map(languageName).join(", ")

/** Heard only by a model that knows hundreds of languages, none of them well. */
export const isExperimental = (code: string, engine: string, beside = "") => ![engine, beside].some((id) => id !== "omnilingual" && speechModel(id)?.languages.includes(code))

export function languageOptions() {
    return SPOKEN_LANGUAGES.map((code) => {
        const own = LANGUAGE_NAMES.get(code)?.own || ""
        const label = languageName(code)
        return {
            value: code,
            label,
            data: own.toLowerCase() === label.toLowerCase() ? "" : own
        }
    }).sort((a, b) => a.label.localeCompare(b.label))
}

let support: Promise<SpeechSupport> | null = null
export const getSpeechSupport = () => (support ||= requestMain(Main.AI_SPEECH_SUPPORT))

/** The models follow from the languages, unless they were chosen by hand. */
export async function setLanguages(languages: string[]) {
    const plan = planListening(languages, await getSpeechSupport())
    ai.update((settings) => {
        const stt = { ...settings.stt, languages }
        if (languages.length && !stt.customModels) Object.assign(stt, { engine: plan.engine, beside: plan.beside })
        return { ...settings, stt }
    })
}
export async function setCustomModels(customModels: boolean) {
    ai.update((settings) => ({
        ...settings,
        stt: { ...settings.stt, customModels }
    }))
    if (!customModels) await setLanguages(get(ai).stt?.languages || [])
}

/** Languages that none of the models in use hears. */
export const unheardLanguages = (languages: string[], engine: string, beside = "") => languages.filter((code) => ![engine, beside].some((id) => speechModel(id)?.languages.includes(code)))

// Scripts of one language, as SoundSearch calls them. Those written in Latin letters can't be told apart.
const SCRIPTS: Record<string, string> = {
    Cyrl: "cyrillic",
    Grek: "greek",
    Arab: "arabic",
    Hebr: "hebrew",
    Deva: "devanagari",
    Beng: "bengali",
    Guru: "gurmukhi",
    Gujr: "gujarati",
    Orya: "oriya",
    Taml: "tamil",
    Telu: "telugu",
    Knda: "kannada",
    Mlym: "malayalam",
    Sinh: "sinhala",
    Thai: "thai",
    Laoo: "thai",
    Khmr: "khmer",
    Mymr: "burmese",
    Kore: "korean",
    Hans: "chinese",
    Hant: "chinese",
    Jpan: "chinese",
    Ethi: "ethiopic"
}
/** Languages that no Bible on this computer is written in, once they have been loaded. */
export function languagesWithoutBible(languages: string[]): string[] {
    const scripts = AiManager.getBibleScripts()
    if (!scripts) return []
    return languages.filter((code) => {
        const script = SCRIPTS[new Intl.Locale(code).maximize().script || ""]
        return script && !scripts.includes(script)
    })
}

export { modelsToDownload }
