import type { AudioLyricsSession, AudioLyricDocument } from "../frontend/audio/lyrics/audioLyricsSession"
export type AudioLyricsEvent = ReturnType<AudioLyricsSession["receive"]>
export interface AudioLyricsReplayRequest {
    clientId: string
    file: string
    engine: "nemotron" | "whisper"
    language: string
    documents: AudioLyricDocument[]
    preferredIds?: string[]
    layoutOverrides?: Record<string, string>
}
export interface AudioLyricsReplayUpdate {
    clientId: string
    sessionId: string
    state: "preparing" | "running" | "complete" | "cancelled" | "error"
    fileName: string
    processedMs: number
    event?: AudioLyricsEvent
    error?: string
}
