// Hears speech as it is said, for Bible references. It listens to the last few seconds again and
// again: at every short pause, since that is where a reference ends, without a break while one is
// being said, and otherwise twice a second.
import { plainWord, type DriverCallbacks, type HeardWindow, type HeardWord, type TranscriptionDriver } from "../sttHelper"
import { int16ToFloat32 } from "./NemotronDriver"
import { tokenWords } from "./ParakeetDriver"
import { ParakeetGraphics } from "./ParakeetGraphics"

const RATE = 16000
const SECONDS = 5
const WINDOW = SECONDS * RATE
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

export class QuickDriver implements TranscriptionDriver {
    private recognizer: Pick<ParakeetGraphics, "recognize"> | null = null
    private audio = new Float32Array(WINDOW)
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
    constructor(private options: DriverCallbacks & { onWindow?: (window: HeardWindow) => void; modelDir: string; runtimeDir?: string; recognizer?: Pick<ParakeetGraphics, "recognize"> }) {}

    async start() {
        this.recognizer = this.options.recognizer || (await this.load())
    }
    private async load() {
        if (!ParakeetGraphics.isAvailable(this.options.runtimeDir)) throw new Error("Quick listening needs Intel graphics")
        const recognizer = new ParakeetGraphics(SECONDS)
        await recognizer.load(this.options.modelDir, this.options.runtimeDir)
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
        const samples = int16ToFloat32(buffer).subarray(-WINDOW)
        if (!samples.length) return
        this.audio.copyWithin(0, samples.length)
        this.audio.set(samples, WINDOW - samples.length)
        this.filled = Math.min(WINDOW, this.filled + samples.length)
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
        this.next()
    }
    async stop() {
        this.stopped = true
        await this.running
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
        if (!paused && this.sinceDecode < hop) return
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
        const { tokens, timestamps } = await this.recognize(this.audio.slice(WINDOW - this.filled))
        const heard = tokenWords(tokens, timestamps, startMs)
        const cut = this.words.some(({ atMs }) => atMs < startMs + CUT_MS) ? startMs + CUT_MS : startMs
        const before = this.words.filter(({ atMs }) => atMs < cut && atMs > endMs - KEEP_MS)
        const after = heard.filter(({ atMs }) => atMs >= cut)
        // two listens time a word a little differently, so one can be on both sides of the cut
        const last = before[before.length - 1]
        if (last && after.length && after[0].atMs - last.atMs < SAME_WORD_MS && plainWord(after[0].text) === plainWord(last.text)) before.pop()
        this.words = [...before, ...after]
        this.options.onWindow?.({ words: this.words, startMs: Math.min(startMs, this.words[0]?.atMs ?? startMs), endMs, latencyMs: Math.round(performance.now() - arrivedAt) })
    }
}
