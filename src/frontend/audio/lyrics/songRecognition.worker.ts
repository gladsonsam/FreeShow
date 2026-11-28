import type { LyricDocument } from "./songRecognition"
import { AudioLyricsSession } from "./audioLyricsSession"
let index = new AudioLyricsSession([])
self.onmessage = (event: MessageEvent<{ type: string; documents?: LyricDocument[]; preferredIds?: string[]; text?: string; transcript?: string; audioMs?: number; revision: number; request?: number }>) => {
    const message = event.data
    try {
        if (message.type === "index") {
            index = new AudioLyricsSession(message.documents || [], message.preferredIds || [])
            self.postMessage({ type: "ready", revision: message.revision, count: index.size })
        } else if (message.type === "reset") {
            index.reset()
        } else if (message.type === "query") {
            self.postMessage({ type: "result", revision: message.revision, request: message.request, ...index.searchEvidence(message.text || "", message.transcript || message.text || "", message.audioMs || 0) })
        }
    } catch (_) {
        self.postMessage({ type: "error", revision: message.revision })
    }
}
