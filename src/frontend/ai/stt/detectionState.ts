import { writable } from "svelte/store"
import type { ListeningState } from "./liveListeningSession"

// Shared by the Smart settings and the floating controls, including model loading
// and microphone errors that are only known by the live session.
export const liveDetectionState = writable<ListeningState>("inactive")

export function detectionState(enabled: boolean, manuallyPaused: boolean, videoPlaying: boolean, session: ListeningState) {
    if (!enabled) return "off"
    if (manuallyPaused) return "paused"
    if (videoPlaying) return "video"
    return session
}
