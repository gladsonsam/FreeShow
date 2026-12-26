import { afterEach, describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ steps: [] as string[], engines: {} as Record<string, any>, heard: {} as Record<string, number> }))
vi.mock("../../training/TrainingCapture", () => ({ TrainingCapture: { event: vi.fn(), audio: vi.fn(), endAudio: vi.fn() } }))
vi.mock("../../IPC/main", () => ({ sendToMain: vi.fn() }))
vi.mock("../setup/LocalModelManager", () => ({ LocalModelManager: { getStatus: async () => ({ ready: true }) } }))
vi.mock("./models/NemotronTranscriber", () => ({
    NemotronTranscriber: class {
        constructor(
            _options: any,
            private segment: any,
            error: any,
            _interim: any,
            private engine: string,
            window: any
        ) {
            h.engines[engine] = { segment, window, error, interim: _interim }
        }
        follow() {}
        async start() {
            h.steps.push(`start:${this.engine}`)
        }
        async stop() {
            h.steps.push(`stop:${this.engine}`)
            this.segment({ text: "final words", start: 0, end: 2 })
        }
        pushAudio(buffer: Uint8Array) {
            h.heard[this.engine] = (h.heard[this.engine] || 0) + buffer.length / 2
        }
        skipAudio(samples: number) {
            h.steps.push(`skip:${samples}`)
        }
    }
}))
import { TrainingCapture } from "../../training/TrainingCapture"
import { sendToMain } from "../../IPC/main"
import { SpeechToText } from "./SpeechToTextManager"
describe("shared song and scripture recognizer", () => {
    afterEach(async () => {
        await SpeechToText.stop()
        h.steps = []
        h.heard = {}
        vi.mocked(TrainingCapture.event).mockClear()
    })
    it("retains final transcript segments and audio anchors before closing the transcription session", async () => {
        await SpeechToText.listen("lyrics-whisper", { language: "en" })
        SpeechToText.pushAudio(new Uint8Array(32000))
        await SpeechToText.stop()
        const records = vi.mocked(TrainingCapture.event).mock.calls
        const segment = records.find(([type]) => type === "transcript_segment")!
        const anchor = records.find(([type]) => type === "transcription_audio_anchor")!
        expect(segment[1]).toMatchObject({ text: "final words", engine: "lyrics-whisper", annotationStatus: "machine generated, unverified" })
        expect(anchor[1]).toMatchObject({ receivedSamples: 16000, sampleRate: 16000 })
        expect(records.findIndex(([type]) => type === "transcript_segment")).toBeLessThan(records.findIndex(([type]) => type === "transcription_session_end"))
    })
    it("stops the previous engine before starting the selected one", async () => {
        await SpeechToText.listen("nemotron", {})
        await SpeechToText.listen("lyrics-whisper", {})
        expect(h.steps).toEqual(["start:nemotron", "stop:nemotron", "start:whisper"])
        expect(SpeechToText.transcriberEngine).toBeTruthy()
    })
    it("passes on quickly heard words, but only those after the last final text", async () => {
        await SpeechToText.listen("parakeet", {})
        await vi.waitFor(() => expect(h.steps).toContain("start:lyrics"))
        SpeechToText.pushAudio(new Uint8Array(32000))
        const shown = () => vi.mocked(sendToMain).mock.lastCall![1]
        const said = [
            { text: "turn", atMs: 1000 },
            { text: "to", atMs: 1300 },
            { text: "John", atMs: 2010 },
            { text: "3:16.", atMs: 2600 }
        ]
        h.engines.quick.window({ words: said, startMs: 0, endMs: 3000 })
        expect(shown()).toEqual({ text: "turn to John 3:16.", interim: true })
        h.engines.parakeet.interim("turn")
        expect(shown()).toEqual({ text: "turn to John 3:16.", interim: true })
        // the two time "John" a little differently
        h.engines.parakeet.segment({ text: "Turn to John", startMs: 0, endMs: 2000 })
        expect(shown()).toEqual({ text: "3:16.", interim: true })
    })
    it("lets the slower engine rest once quick listening hears everything, and calls it back when that fails", async () => {
        const second = () => SpeechToText.pushAudio(new Uint8Array(32000))
        const sent = (channel: string) =>
            vi
                .mocked(sendToMain)
                .mock.calls.filter(([id]) => id === channel)
                .map(([, data]) => data as any)
        await SpeechToText.listen("parakeet", {})
        await vi.waitFor(() => expect(h.steps).toContain("start:lyrics"))
        vi.mocked(sendToMain).mockClear()
        for (let i = 0; i < 20; i++) second()
        expect(h.heard).toMatchObject({ parakeet: 15 * 16000, quick: 20 * 16000 })

        const words = Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, atMs: i * 1000 }))
        h.engines.quick.window({ words, startMs: 0, endMs: 20000 })
        h.engines.quick.window({ words, startMs: 0, endMs: 21000 })
        expect(sent("AI_HEARD")).toEqual([expect.objectContaining({ words: words.slice(8), startMs: 8000, endMs: 20000 })])
        // what it says from now on was heard already
        h.engines.parakeet.segment({ text: "w9 w10", startMs: 9000, endMs: 11000 })
        const finals = () =>
            sent("AI_TRANSCRIPT")
                .filter(({ interim }) => !interim)
                .map(({ text }) => text)
        expect(finals()).toEqual(["w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 w12 w13 w14"])
        // a long silence: the last words before it are final too
        h.engines.quick.window({ words: [{ text: "again", atMs: 60000 }], startMs: 56000, endMs: 61000 })
        expect(finals()[1]).toBe("w15 w16 w17 w18 w19")

        h.engines.quick.error("The graphics do not answer")
        second()
        expect(h.steps).toContain("skip:80000")
        expect(h.heard.parakeet).toBe(16 * 16000)
    })
})
