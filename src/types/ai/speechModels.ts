// The speech models FreeShow can use, which languages each of them hears, and which to use for the
// languages spoken in a service. Adding a language is a matter of adding a model to this list.

export interface SpeechModel {
    id: string
    name: string
    languages: string[]
    megabytes: number
    /** Needs a 64-bit computer. */
    needs64Bit?: boolean
    /** Hears one or a few languages well, and can listen next to a model that does not know them. */
    beside?: boolean
}

const list = (languages: string) => languages.split(" ")

const koyal = (language: string, name: string): SpeechModel => ({
    id: `koyal-${language}`,
    name: `Koyal ${name}`,
    languages: [language],
    megabytes: 260,
    needs64Bit: true,
    beside: true
})
const indic = (language: string, name: string): SpeechModel => ({
    id: `indicconformer-${language}`,
    name: `IndicConformer ${name}`,
    languages: [language],
    megabytes: 482,
    needs64Bit: true,
    beside: true
})

// Of two that hear a language, the first is the better one.
export const SPEECH_MODELS: SpeechModel[] = [
    {
        id: "nemotron",
        name: "Nemotron",
        languages: list("en es fr it pt nl de tr ru ar hi ja ko vi uk pl sv cs nb da bg fi hr sk zh hu ro et"),
        megabytes: 682
    },
    { id: "parakeet", name: "Parakeet", languages: ["en"], megabytes: 661 },
    {
        id: "lyrics-whisper",
        name: "Whisper medium",
        languages: list("en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta nb th ur hr bg lt cy sk te fa lv bn sr az sl kn et mk eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo fil mg as tt haw ln ha ba jv su"),
        megabytes: 947
    },
    koyal("hi", "Hindi"),
    koyal("kn", "Kannada"),
    koyal("ml", "Malayalam"),
    koyal("ta", "Tamil"),
    koyal("te", "Telugu"),
    indic("bn", "Bengali"),
    indic("brx", "Bodo"),
    indic("doi", "Dogri"),
    indic("gu", "Gujarati"),
    indic("hi", "Hindi"),
    indic("kn", "Kannada"),
    indic("ks", "Kashmiri"),
    indic("kok", "Konkani"),
    indic("mai", "Maithili"),
    indic("ml", "Malayalam"),
    indic("mr", "Marathi"),
    indic("ne", "Nepali"),
    indic("or", "Odia"),
    indic("pa", "Punjabi"),
    indic("sa", "Sanskrit"),
    indic("sat", "Santali"),
    indic("ta", "Tamil"),
    indic("te", "Telugu"),
    indic("ur", "Urdu"),
    {
        id: "omnilingual",
        name: "Omnilingual",
        languages: list(
            "ab ace ach ady aeb af ak aln alt am an ann anp ar arq ars ary arz as asa ast av awa ay az ba bal ban bas bax bbc bbj be bem bew bfd bg bgc bho bi bik bjn bkm blt bm bn bo bqi br brh brx bs bss bug bum byv ca car ce ceb cgg chm ckb crh crk crs cs cv cy da dar dav de dgr din dje doi dsb dtp dua dv dyo dyu dz dzg ebu ee eka el en eo es esu et eu ewo fa fan ff fi fil fj fo fon fr fy ga gag gil gl glk gn gor grb gu guc gur guz gv gwi ha hak haw he hi hif hil hr hsb ht hu hy hz ia iba ibb id ig ik ilo is it ja jam jmc jv ka kaa kab kac kaj kam kbd kbl kcg kde kea kek ken kha khq khw ki kj kk kkj kln km kn ko kok kpe kr krc kri krj krl kru ks ksb ksf ku kum kv kw ky la lag lah lam lb lg lij ln lo lsm lt ltg lua luo lus luy lv lzz mad maf mag mai mak men mer mfe mg mgh mgo mh mi min mk ml mn mni mos mr mrj ms mt mua mwv my myv nan nap nb ne new ng nia nl nmg nnh nog nso nus ny nyn nyo nzi oc ojb om or os pa pag pam pap pau pcm pis pl pms ps pt qu quc qug raj rap rhg rif rm rn ro rof rom ru rug rw sah saq sas sba sbp sc scn sco sd seh sei ses sg shi shn si sid sk sl sm sn snk so sq sr srn srr su suk sus sv sw ta tcy te tem teo ter tg th ti tig tk tkr tli tly tmh tn tpi tr trv trw ts tt udm ug uk umb ur uz vai vi vmw vro vun wal war wo xal xh xmf xnr xog yao yav ybb yi yo yue za zap zh zu zza"
        ),
        megabytes: 328,
        beside: true
    }
]

export const speechModel = (id: string | undefined) => SPEECH_MODELS.find((model) => model.id === id)

/** Every language that can be heard, without the region: "pt" for "pt-BR". */
export const SPOKEN_LANGUAGES = [...new Set(SPEECH_MODELS.filter(({ id }) => id !== "lyrics-whisper").flatMap(({ languages }) => languages))]

/**
 * @property languageModels whether the models for one language run on this computer
 * @property graphics those of an Intel processor, which make the larger models quick
 */
export interface SpeechSupport {
    languageModels: boolean
    graphics: boolean
}
export interface ListeningPlan {
    engine: string
    beside: string // a second model, or none
    unheard: string[]
}

/**
 * The models for these languages, the most spoken one first. One is enough when it hears all of them;
 * a second one only listens when the first cannot.
 */
export function planListening(languages: string[], support: SpeechSupport): ListeningPlan {
    const hears = (id: string, language: string) => !!speechModel(id)?.languages.includes(language)
    const common = languages.filter((language) => hears("nemotron", language))
    const others = languages.filter((language) => !common.includes(language))
    const modelFor = (language: string | undefined) => (language && SPEECH_MODELS.find((model) => model.beside && model.languages.includes(language) && (support.languageModels || !model.needs64Bit))?.id) || ""

    // Parakeet follows songs as well, but is slow without graphics
    const base = !common.length && others.length ? modelFor(others[0]) : common.length && common.every((language) => language === "en") && support.graphics ? "parakeet" : "nemotron"
    const missing = others.filter((language) => !hears(base, language))
    // one that hears them all, or the best one for the first
    const beside = SPEECH_MODELS.find((model) => model.beside && missing.length > 1 && missing.every((language) => model.languages.includes(language)))?.id || modelFor(missing[0])
    return {
        engine: base || "nemotron",
        beside,
        unheard: missing.filter((language) => !hears(beside, language))
    }
}

/** What these models need on this computer. Quick listening is what makes Parakeet quick. */
export function modelsToDownload(engine: string, beside = ""): { id: string; name: string; megabytes: number }[] {
    const models = [engine, beside].flatMap((id) => speechModel(id) || [])
    const quick =
        engine === "parakeet"
            ? [
                  {
                      id: "quick-listening",
                      name: "Parakeet (graphics)",
                      megabytes: 1400
                  }
              ]
            : []
    return [...models, ...quick].map(({ id, name, megabytes }) => ({
        id,
        name,
        megabytes
    }))
}

/** What a model has to be told, when it hears more languages than are spoken. */
export function languageOption(engine: string, languages: string[]): string | undefined {
    const heard = languages.filter((language) => speechModel(engine)?.languages.includes(language))
    return heard.length === 1 ? heard[0] : undefined
}
