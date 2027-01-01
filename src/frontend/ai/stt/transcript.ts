import { videoPlaybackPriority } from "../../audio/playbackPriority"
import { heardText } from "../../audio/lyrics/heardWords"
import { songRecognitionController } from "../../audio/lyrics/songRecognitionController"
import { get } from "svelte/store"
import { ai, sttBeside, sttTranscript } from "../../stores"
import { newToast } from "../../utils/common"
import { AiManager } from "../manager/AiManager"

type TranscriptPart = {
    text: string
    interim?: boolean
    beside?: boolean // from a second model, for another language

    startMs?: number
    endMs?: number

    language?: string
    music?: boolean
    utteranceEnd?: boolean
    confidence?: number
    glue?: boolean
}

interface PushedWord {
    words: number
    confidence?: number
}

export class Transcript {
    private static readonly MAX_TRANSCRIPT_CHARS = 10000
    private static readonly INTERIM_DEBOUNCE_MS = 350
    private static readonly MIN_SEARCH_INTERVAL_MS = 2000 // searching every verse for a quote takes a while
    private static lastProcessedAt = 0

    static heard(window: Parameters<typeof songRecognitionController.receiveWindow>[0]) {
        if (get(ai).enabled && !get(videoPlaybackPriority)) songRecognitionController.receiveWindow(window)
    }

    /** The last seconds in a language that is compared by sound rather than by its words. */
    static said({ text, endMs, latencyMs }: { text: string; endMs: number; latencyMs?: number }) {
        if (!get(ai).enabled || get(videoPlaybackPriority)) return
        text = heardText(text)
        songRecognitionController.receiveSound({ text, endMs, latencyMs })
        void AiManager.said(text)
    }

    private static pushBeside({ text, interim }: TranscriptPart) {
        sttBeside.update((heard) =>
            interim
                ? { ...heard, unprocessed: text }
                : {
                      ...heard,
                      finalized: `${heard.finalized} ${text}`.trim().slice(-this.MAX_TRANSCRIPT_CHARS),
                      unprocessed: ""
                  }
        )
    }

    static push(part: TranscriptPart) {
        if (!get(ai).enabled || get(videoPlaybackPriority)) return
        if (part.beside) return this.pushBeside(part)

        songRecognitionController.receive(part)

        // Sound labels such as "[Music]" are not speech, but used to be matched to Bible verses.
        const textPart = heardText(part.text)
        if (!textPart && !part.interim) return

        sttTranscript.update((t) => {
            if (part.interim) return { ...t, unprocessed: textPart }

            const wordCount = part.glue ? 0 : textPart.split(/\s+/).filter(Boolean).length
            this.pushed = [...this.pushed, { words: wordCount, confidence: part.confidence }].slice(-40)

            const separator = t.finalized && !part.glue ? " " : ""
            const finalized = (t.finalized + separator + textPart).slice(-this.MAX_TRANSCRIPT_CHARS)

            return { finalized, unprocessed: "" }
        })

        if (this.interimTimeout) clearTimeout(this.interimTimeout)

        if (part.interim) {
            // a spoken reference is worth showing before the sentence is over
            const before = get(sttTranscript).finalized.trim().split(/\s+/).slice(-this.OVERLAP_WORDS).join(" ")
            if (textPart) void AiManager.findReference(`${before} ${textPart}`.trim())

            this.interimTimeout = setTimeout(
                () => {
                    this.interimTimeout = null
                    this.processPendingChunk()
                },
                Math.max(this.INTERIM_DEBOUNCE_MS, this.lastProcessedAt + this.MIN_SEARCH_INTERVAL_MS - Date.now())
            )
        } else {
            this.interimTimeout = null
            this.processPendingChunk()
        }
    }

    static clearPending() {
        if (this.interimTimeout) clearTimeout(this.interimTimeout)
        this.interimTimeout = null
        sttTranscript.update((t) => ({ ...t, unprocessed: "" }))
        this.lastSentWords = get(sttTranscript).finalized.trim().split(/\s+/).filter(Boolean).slice(-this.MAX_CHUNK_WORDS)
    }

    static copy(text: string) {
        if (!text) return

        navigator.clipboard.writeText(text)
        newToast("actions.copied")
    }

    private static processPendingChunk() {
        if (get(videoPlaybackPriority)) return
        this.lastProcessedAt = Date.now()
        const chunk = this.getTranscriptChunk()
        if (chunk.newWordsCount === 0) return

        AiManager.processSTTChunk(chunk)
    }

    private static readonly OVERLAP_WORDS = 8
    private static readonly MAX_CHUNK_WORDS = 120

    private static interimTimeout: ReturnType<typeof setTimeout> | null = null
    private static lastSentWords: string[] = []
    private static pushed: PushedWord[] = []

    private static confidenceOfLast(wordCount: number): number | undefined {
        let sum = 0
        let words = 0
        let covered = 0

        for (let i = this.pushed.length - 1; i >= 0 && covered < wordCount; i--) {
            const push = this.pushed[i]
            if (push.confidence !== undefined && push.words) {
                sum += push.confidence * push.words
                words += push.words
            }
            covered += push.words
        }

        return words ? Math.round(sum / words) : undefined
    }

    private static getTranscriptChunk() {
        const { finalized = "", unprocessed = "" } = get(sttTranscript)
        const combined = `${finalized} ${unprocessed}`.trim()
        if (!combined) return this.resetState()

        let words = combined.split(/\s+/).filter(Boolean)
        if (!words.length) return this.resetState()

        if (words.length > this.MAX_CHUNK_WORDS) words = words.slice(-this.MAX_CHUNK_WORDS)

        const startIdx = this.calculateStartIndex(words)
        const newWordsCount = words.length - startIdx
        const chunkStartIdx = Math.max(0, startIdx - this.OVERLAP_WORDS)

        this.lastSentWords = words

        return {
            chunkWithOverlap: words.slice(chunkStartIdx).join(" "),
            newWordsCount,
            confidence: this.confidenceOfLast(newWordsCount)
        }
    }

    private static resetState() {
        this.lastSentWords = []
        this.pushed = []
        return { chunkWithOverlap: "", newWordsCount: 0 }
    }

    private static calculateStartIndex(words: string[]): number {
        if (!this.lastSentWords.length) return 0

        const last = this.lastSentWords.map((w) => w.toLowerCase())
        const curr = words.map((w) => w.toLowerCase())

        // 1. Direct prefix match
        let prefixCount = 0
        while (prefixCount < last.length && prefixCount < curr.length && last[prefixCount] === curr[prefixCount]) {
            prefixCount++
        }
        if (prefixCount > 0 && prefixCount >= last.length - 3) return prefixCount

        // 2. Seam match
        const maxSeam = Math.min(last.length, curr.length, 30)
        for (let seam = maxSeam; seam >= 3; seam--) {
            const tail = last.slice(-seam)
            const head = curr.slice(0, seam)
            if (tail.every((w, idx) => w === head[idx])) return seam
        }

        return 0
    }
}

videoPlaybackPriority.subscribe((playing) => {
    if (playing) Transcript.clearPending()
})
