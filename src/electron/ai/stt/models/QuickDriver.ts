// Hears speech as it is said, for Bible references. It listens to the last few seconds again and
// again: at every short pause, since that is where a reference ends, without a break while one is
// being said, and otherwise twice a second. The same way a second model listens for a language that
// the first does not know, less often and giving way when the computer is busy.
import { plainWord, type DriverCallbacks, type HeardWindow, type HeardWord, type TranscriptionDriver } from "../sttHelper"
import { int16ToFloat32 } from "./NemotronDriver"
import { NemoRecognizer, type WindowRecognizer } from "./NemoRecognizer"
import { tokenWords } from "./ParakeetDriver"

const RATE = 16000
const SECONDS = 5
const SHORTEST = RATE / 2
const HOP = RATE / 2
const HOP_CLOSELY = RATE / 10
const CLOSELY = 3 * RATE // the time it takes to say the rest of a reference
const HOP_WHILE_FOLLOWING = 3 * RATE // leaves the graphics to the lyrics follower
const PAUSE = RATE / 4
const QUIET = 0.15 // of the loudest sound lately
const SILENCE = 0.0003
const FADE_PER_SECOND = 0.8
const CUT_MS = 400 // the first word of a window may have lost its beginning
const SAME_WORD_MS = 200
const KEEP_MS = 20000
const STUCK_MS = 15000
const SETTLE_MS = 3000 // the newest words can still change
const SEGMENT_MS = 6000
const REST = 2 // times as long as it listened, for a model that must not slow down others
const SLOW_TIMES = 5 // in a row

/** How to listen with another model than the quick one. */
export interface Listening {
    recognizer: () => Promise<WindowRecognizer>
    seconds: number
    language?: string
}

export class QuickDriver implements TranscriptionDriver {
    private recognizer: WindowRecognizer | null = null
    private window: number
    private audio: Float32Array
    private filled = 0
    private totalSamples = 0
    private sinceDecode = 0
    private unheard = 0 // sound, not silence, that no decode has covered
    private quiet = 0
    private loudest = 0
    private arrivedAt = 0
    private words: HeardWord[] = []
    private following = false
    private closelyUntil = 0
    private running: Promise<void> | null = null
    private stopped = false
    private rest = 0
    private slow = 0
    private settledMs = 0 // words before this were sent as final text
    private settledWord = ""
    constructor(
        private options: DriverCallbacks & {
            onWindow?: (window: HeardWindow) => void
            modelDir: string
            runtimeDir?: string
            recognizer?: WindowRecognizer
            listening?: Listening
        }
    ) {
        this.window = (options.listening?.seconds || SECONDS) * RATE
        this.audio = new Float32Array(this.window)
    }

    async start() {
        this.recognizer = this.options.recognizer || (await (this.options.listening?.recognizer || this.load.bind(this))())
    }
    private async load() {
        if (NemoRecognizer.device(this.options.runtimeDir) !== "GPU") throw new Error("Quick listening needs Intel graphics")
        const recognizer = new NemoRecognizer(SECONDS)
        await recognizer.load(this.options.modelDir, this.options.runtimeDir, {
            runtime: "openvino",
            encoder: "encoder-model.fp16.onnx",
            decoder: "decoder_joint-model.onnx"
        })
        return recognizer
    }
    // whether the lyrics follower is at work
    follow(following: boolean) {
        this.following = following
    }
    // while a reference is being said
    listenClosely() {
        this.closelyUntil = this.totalSamples + CLOSELY
        this.next()
    }
    skipAudio(samples: number) {
        if (samples <= 0) return
        this.filled = 0
        this.unheard = 0
        this.totalSamples += samples
    }
    pushAudio(buffer: Uint8Array) {
        if (this.stopped) return
        const samples = int16ToFloat32(buffer).subarray(-this.window)
        if (!samples.length) return
        this.audio.copyWithin(0, samples.length)
        this.audio.set(samples, this.window - samples.length)
        this.filled = Math.min(this.window, this.filled + samples.length)
        this.totalSamples += samples.length
        this.sinceDecode += samples.length
        this.arrivedAt = performance.now()

        let square = 0
        for (const value of samples) square += value * value
        const level = Math.sqrt(square / samples.length)
        this.loudest = Math.max(level, this.loudest * Math.pow(FADE_PER_SECOND, samples.length / RATE))
        if (level < SILENCE || level < this.loudest * QUIET) this.quiet += samples.length
        else {
            this.quiet = 0
            this.unheard += samples.length
        }
        if (this.quiet > (SETTLE_MS / 1000) * RATE && !this.running && !this.unheard && this.words.some(({ atMs }) => atMs >= this.settledMs)) this.settle(true)
        this.next()
    }
    async stop() {
        this.stopped = true
        await this.running
        this.settle(true)
        this.recognizer = null
    }
    /** Waits for the sound pushed so far, which a live session never has to do. */
    async settled() {
        await this.running
    }

    private next() {
        if (this.running || this.stopped || !this.recognizer || !this.unheard || this.filled < SHORTEST) return
        const paused = this.quiet >= PAUSE
        const hop = this.totalSamples < this.closelyUntil ? HOP_CLOSELY : this.following ? HOP_WHILE_FOLLOWING : HOP
        if (this.sinceDecode < (paused ? this.rest : Math.max(hop, this.rest))) return
        this.running = this.decode()
            .catch((error) => this.options.onError(String(error?.message || error)))
            .finally(() => {
                this.running = null
                // let the sound that came in meanwhile arrive first
                setTimeout(() => this.next(), 10)
            })
    }
    // Others rely on this one, so they have to know when the graphics give up.
    private async recognize(samples: Float32Array) {
        let timer: NodeJS.Timeout | undefined
        const stuck = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("The graphics do not answer")), STUCK_MS)))
        try {
            return await Promise.race([this.recognizer!.recognize(samples), stuck])
        } finally {
            clearTimeout(timer)
        }
    }
    private async decode() {
        this.sinceDecode = 0
        this.unheard = 0
        const { arrivedAt } = this
        const endMs = this.totalSamples / (RATE / 1000)
        const startMs = endMs - this.filled / (RATE / 1000)
        const began = performance.now()
        const { tokens, timestamps } = await this.recognize(this.audio.slice(this.window - this.filled))
        if (this.options.listening) this.giveWay(performance.now() - began)
        const heard = tokenWords(tokens, timestamps, startMs)
        const cut = this.words.some(({ atMs }) => atMs < startMs + CUT_MS) ? startMs + CUT_MS : startMs
        const before = this.words.filter(({ atMs }) => atMs < cut && atMs > endMs - KEEP_MS)
        const after = heard.filter(({ atMs }) => atMs >= cut)
        // two listens time a word a little differently, so one can be on both sides of the cut
        const last = before[before.length - 1]
        if (last && after.length && after[0].atMs - last.atMs < SAME_WORD_MS && plainWord(after[0].text) === plainWord(last.text)) before.pop()
        this.words = [...before, ...after]
        this.options.onWindow?.({
            words: this.words,
            startMs: Math.min(startMs, this.words[0]?.atMs ?? startMs),
            endMs,
            latencyMs: Math.round(performance.now() - arrivedAt)
        })
        this.settle()
    }
    private giveWay(tookMs: number) {
        this.rest = Math.min(this.window / 2, tookMs * (RATE / 1000) * (1 + REST))
        // what is heard this late is of no use, and everything else suffers
        this.slow = tookMs > (this.window / RATE) * 500 ? this.slow + 1 : 0
        if (this.slow >= SLOW_TIMES) throw new Error("This computer is too slow for a second language")
    }

    // Words that will not change any more are final text, several at a time.
    private settle(all = false) {
        if (!this.options.listening) return
        const endMs = this.totalSamples / (RATE / 1000)
        const settled = all ? endMs : endMs - SETTLE_MS
        const rest = this.words.filter(({ atMs }) => atMs >= this.settledMs)
        // the word at the border can be timed a little differently each time
        if (rest.length && plainWord(rest[0].text) === this.settledWord && rest[0].atMs - this.settledMs < 300) rest.shift()
        const { language } = this.options.listening
        if (!rest.length || (!all && settled - this.settledMs < SEGMENT_MS)) return this.options.onInterim?.(rest.map(({ text }) => text).join(" "))

        const final = rest.filter(({ atMs }) => atMs < settled)
        if (final.length)
            this.options.onSegment({
                text: final.map(({ text }) => text).join(" "),
                startMs: this.settledMs,
                endMs: settled,
                language,
                utteranceEnd: true
            })
        this.settledWord = plainWord(final[final.length - 1]?.text || "")
        this.settledMs = settled
        this.options.onInterim?.(
            rest
                .slice(final.length)
                .map(({ text }) => text)
                .join(" ")
        )
    }
}
