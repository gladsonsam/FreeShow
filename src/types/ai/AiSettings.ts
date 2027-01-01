export interface AiSettings {
    enabled?: boolean
    quiet?: boolean // listen and log, but never show or present anything
    stt?: SttSettings
    llm?: LlmSettings

    scripture?: AiScriptureSettings
}

interface SttSettings {
    // enabled?: boolean
    micDeviceId?: string
    micDeviceLabel?: string // finds the same input again when its id changes, e.g. after reinstalling Windows

    languages?: string[] // spoken in the services, the most spoken one first
    customModels?: boolean // the models below were chosen by hand, not for these languages
    engine?: string
    beside?: string // a second model, for a language that the engine does not know
    // per-engine options
    engineOptions?: {
        [key: string]: SttEngineOptions
    }
}

export interface SttEngineOptions {
    customPath?: string

    language?: string // transcription language
    model?: string
    customModelPath?: string

    // WIP interpretationMode
    interpretationMode?: boolean
    listenLanguage?: string
    spokenLanguages?: string[]
}

interface LlmSettings {
    provider?: string
    model?: string
}

export type ConfidenceLevels = "ask" | "highest" | "high" | "medium"
interface AiScriptureSettings {
    confidence?: ConfidenceLevels
}
