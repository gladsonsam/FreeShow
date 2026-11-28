import { get, writable } from "svelte/store"
import { Main } from "../../../types/IPC/Main"
import type { AudioLyricsEvent, AudioLyricsReplayUpdate } from "../../../types/AutoLyricsReplay"
import { requestMain, sendMain } from "../../IPC/main"
import { activeProject, categories, projects, shows, textCache } from "../../stores"
export const audioFileReplay = writable<{ state: AudioLyricsReplayUpdate["state"] | "idle"; sessionId: string; clientId: string; engine: string; language: string; fileName: string; processedMs: number; events: AudioLyricsEvent[]; error: string }>({ state: "idle", sessionId: "", clientId: "", engine: "", language: "", fileName: "", processedMs: 0, events: [], error: "" })
let request = 0
export function receiveAudioReplay(update: AudioLyricsReplayUpdate) {
    audioFileReplay.update((state) => {
        if (state.clientId !== update.clientId || state.state === "cancelled") return state
        if (state.sessionId && state.sessionId !== update.sessionId) return state
        return { ...state, sessionId: update.sessionId, fileName: update.fileName, state: update.state, processedMs: update.processedMs, events: update.event ? [...state.events, update.event] : state.events, error: update.error || "" }
    })
}
export async function startAudioReplay(file: File, engine: "nemotron" | "whisper", language: string) {
    const previous = get(audioFileReplay)
    if (["preparing", "running"].includes(previous.state)) return
    const token = ++request
    const clientId = crypto.randomUUID()
    audioFileReplay.set({ state: "preparing", clientId, engine, language, sessionId: "", fileName: file.name, processedMs: 0, events: [], error: "" })
    const allShows = get(shows),
        allCategories = get(categories)
    const documents = Object.entries(get(textCache)).flatMap(([id, text]) => {
        const show = allShows[id],
            category = show && allCategories[show.category || ""]
        return show && !category?.isArchive && (show.category === "song" || category?.icon === "song") && typeof text === "string" && text.trim() ? [{ id, title: show.name, text }] : []
    })
    const layoutOverrides: Record<string, string> = {}
    for (const entry of get(projects)[get(activeProject) || ""]?.shows || []) if (entry.id && entry.layout) layoutOverrides[entry.id] = entry.layout
    try {
        const result = await requestMain(Main.AUTO_LYRICS_REPLAY_START, { clientId, file: window.api.showFilePath(file), engine, language, documents, layoutOverrides, preferredIds: (get(projects)[get(activeProject) || ""]?.shows || []).map((entry) => entry.id).filter((id): id is string => typeof id === "string") }, undefined, 120000)
        if (token !== request) return
        if (!result?.sessionId) audioFileReplay.update((s) => ({ ...s, state: "error", error: result?.error || "Could not start audio replay." }))
        else audioFileReplay.update((s) => ({ ...s, sessionId: result.sessionId! }))
    } catch (error) {
        if (token === request) audioFileReplay.update((s) => ({ ...s, state: "error", error: String((error as Error).message) }))
    }
}
export function stopAudioReplay() {
    request++
    sendMain(Main.AUTO_LYRICS_REPLAY_STOP)
    audioFileReplay.update((s) => ({ ...s, state: "cancelled" }))
}
export function exportAudioReplay() {
    const state = get(audioFileReplay)
    const blob = new Blob([JSON.stringify({ fileName: state.fileName, engine: state.engine, language: state.language, processedMs: state.processedMs, status: state.state, events: state.events, annotationStatus: "Engine predictions; not verified song or slide cues" }, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob),
        link = document.createElement("a")
    link.href = url
    link.download = "auto-lyrics-audio-results.json"
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}
