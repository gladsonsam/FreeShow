import { LyricFollower, type HeardLetters } from "./lyricFollower"
import { SlideHinter, type HeardWord, type HintSong } from "./slideHint"
import { SongAdvisor, type AdvisorDocument } from "./songAdvisor"

type Query = { type: "query"; text: string; words?: HeardWord[]; letters?: HeardLetters; sound?: boolean; isReading?: boolean; startMs?: number; endMs: number; latencyMs: number; revision: number; request: number }
type Message = { type: "index"; documents: AdvisorDocument[]; preferredIds: string[]; revision: number } | { type: "live"; live: HintSong | null } | { type: "dismiss"; id: string } | { type: "reset" } | Query

const ADVICE_MS = 11500 // overlapping windows would confirm a song with the same words twice

const FOLLOWED_MS = 10000 // without news from the follower for this long, words have to do

let advisor = new SongAdvisor([])
const hinter = new SlideHinter()
const follower = new LyricFollower()
let followedMs = -Infinity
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
            follower.setSong(live?.isLyrics ? live : null)
            if (!live?.isLyrics) followedMs = -Infinity
        } else if (message.type === "dismiss") advisor.dismiss(message.id)
        else if (message.type === "reset") advisor.reset()
        else if (message.type === "query") {
            const answer = { type: "result", revision: message.revision, request: message.request }
            const seenMs = message.endMs + message.latencyMs
            if (message.sound) {
                self.postMessage({ ...answer, advice: advisor.receiveSound(message) })
                return
            }
            if (message.letters) {
                followedMs = message.endMs
                self.postMessage({ ...answer, advice: null, hint: follower.receive(message.letters, message.endMs, seenMs), followed: true })
                return
            }
            if (message.endMs < followedMs - FOLLOWED_MS) followedMs = -Infinity // the microphone was restarted
            const fromWords = message.words ? hinter.receive(message.words, seenMs) : null
            // the follower knows the song on screen better, but not one the operator just left
            const followed = message.endMs - followedMs < FOLLOWED_MS && (!fromWords || fromWords.showId === live?.id)
            self.postMessage({ ...answer, advice: advise(message), hint: followed ? undefined : fromWords })
        }
    } catch (_) {
        self.postMessage({
            type: "error",
            revision: "revision" in message ? message.revision : undefined
        })
    }
}
