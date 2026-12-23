import { SongAdvisor, type AdvisorDocument, type LiveSong } from "./songAdvisor"

type Message = { type: "index"; documents: AdvisorDocument[]; preferredIds: string[]; revision: number } | { type: "live"; live: LiveSong | null } | { type: "dismiss"; id: string } | { type: "reset" } | { type: "query"; text: string; startMs?: number; endMs: number; latencyMs: number; revision: number; request: number }

let advisor = new SongAdvisor([])
let live: LiveSong | null = null
self.onmessage = (event: MessageEvent<Message>) => {
    const message = event.data
    try {
        if (message.type === "index") {
            // a library edit mid-song must not bring back suggestions that were already dealt with
            advisor = new SongAdvisor(message.documents, message.preferredIds, advisor)
            advisor.setLive(live)
            self.postMessage({ type: "ready", revision: message.revision, count: advisor.size })
        } else if (message.type === "live") {
            live = message.live
            advisor.setLive(live)
        } else if (message.type === "dismiss") advisor.dismiss(message.id)
        else if (message.type === "reset") advisor.reset()
        else if (message.type === "query") self.postMessage({ type: "result", revision: message.revision, request: message.request, advice: advisor.receive(message, message.latencyMs) })
    } catch (_) {
        self.postMessage({
            type: "error",
            revision: "revision" in message ? message.revision : undefined
        })
    }
}
