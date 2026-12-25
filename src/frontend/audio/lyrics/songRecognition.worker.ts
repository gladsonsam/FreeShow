import { SlideHinter, type HeardWord, type HintSong } from "./slideHint"
import { SongAdvisor, type AdvisorDocument } from "./songAdvisor"

type Query = { type: "query"; text: string; words?: HeardWord[]; startMs?: number; endMs: number; latencyMs: number; revision: number; request: number }
type Message = { type: "index"; documents: AdvisorDocument[]; preferredIds: string[]; revision: number } | { type: "live"; live: HintSong | null } | { type: "dismiss"; id: string } | { type: "reset" } | Query

const ADVICE_MS = 11500 // overlapping windows would confirm a song with the same words twice

let advisor = new SongAdvisor([])
const hinter = new SlideHinter()
let live: HintSong | null = null
let advisedMs = -Infinity

function advise(message: Query) {
    if (message.words) {
        if (message.endMs < advisedMs) advisedMs = -Infinity // the microphone was restarted
        if (message.endMs - advisedMs < ADVICE_MS) return null
        advisedMs = message.endMs
    }
    return advisor.receive(message, message.latencyMs)
}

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
            hinter.setSong(live)
        } else if (message.type === "dismiss") advisor.dismiss(message.id)
        else if (message.type === "reset") advisor.reset()
        else if (message.type === "query") {
            const hint = message.words ? hinter.receive(message.words, message.endMs + message.latencyMs) : null
            self.postMessage({ type: "result", revision: message.revision, request: message.request, advice: advise(message), hint })
        }
    } catch (_) {
        self.postMessage({
            type: "error",
            revision: "revision" in message ? message.revision : undefined
        })
    }
}
