import { LyricIndex, type LyricDocument } from "./songRecognition"
let index = new LyricIndex([])
self.onmessage = (event: MessageEvent<{ type: string; documents?: LyricDocument[]; text?: string; revision: number; request?: number }>) => {
    const message = event.data
    try {
        if (message.type === "index") {
            index = new LyricIndex(message.documents || [])
            self.postMessage({ type: "ready", revision: message.revision, count: index.size })
        } else if (message.type === "query") {
            self.postMessage({ type: "result", revision: message.revision, request: message.request, candidates: index.search(message.text || "") })
        }
    } catch (_) {
        self.postMessage({ type: "error", revision: message.revision })
    }
}
