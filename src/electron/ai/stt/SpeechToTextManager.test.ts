import { afterEach, describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ steps: [] as string[], engines: {} as Record<string, any> }))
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
        pushAudio() {}
        easeOff(easy: boolean) {
            h.steps.push(`easy:${easy}`)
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
    it("takes the text from quick listening once that hears everything, and goes back when it fails", async () => {
        const second = () => SpeechToText.pushAudio(new Uint8Array(32000))
        const sent = (channel: string) =>
            vi
                .mocked(sendToMain)
                .mock.calls.filter(([id]) => id === channel)
                .map(([, data]) => data as any)
        await SpeechToText.listen("parakeet", {})
        await vi.waitFor(() => expect(h.steps).toContain("start:lyrics"))
        vi.mocked(sendToMain).mockClear()
        for (let i = 0; i < 15; i++) second()
        expect(h.steps).not.toContain("easy:true")
        second()
        expect(h.steps.pop()).toBe("easy:true")

        const words = Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, atMs: i * 1000 }))
        h.engines.quick.window({ words, startMs: 0, endMs: 20000 })
        // the slower engine still finds the songs, but what it writes was heard already
        h.engines.parakeet.window({ words, startMs: 8000, endMs: 20000 })
        expect(sent("AI_HEARD")).toHaveLength(1)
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
        expect(h.steps).toContain("easy:false")
        h.engines.parakeet.segment({ text: "and more", startMs: 61000, endMs: 67000 })
        expect(finals().pop()).toBe("and more")
    })
    it("listens for another language with a second model, and goes on without it when it fails", async () => {
        vi.mocked(sendToMain).mockClear()
        const sent = (channel: string) =>
            vi
                .mocked(sendToMain)
                .mock.calls.filter(([id]) => id === channel)
                .map(([, data]) => data as any)
        await SpeechToText.listen("nemotron", {}, "koyal-ml")
        await vi.waitFor(() => expect(sent("AI_BESIDE_STATUS")).toEqual([{ model: "koyal-ml", state: "listening", message: undefined }]))
        SpeechToText.pushAudio(new Uint8Array(32000))
        const second = h.engines["language:koyal-ml"]
        second.window({
            words: [
                { text: "പഴയത്", atMs: 1000 },
                { text: "സങ്കീർത്തനം", atMs: 15000 },
                { text: "23", atMs: 16000 }
            ],
            startMs: 0,
            endMs: 17000
        })
        expect(sent("AI_SAID")).toEqual([expect.objectContaining({ text: "സങ്കീർത്തനം 23", language: "ml" })])
        second.segment({ text: "സങ്കീർത്തനം 23", startMs: 15000, endMs: 17000 })
        expect(sent("AI_TRANSCRIPT")).toEqual([expect.objectContaining({ text: "സങ്കീർത്തനം 23", beside: true })])
        expect(sent("AI_HEARD")).toEqual([])

        second.error("This computer is too slow for a second language")
        expect(sent("AI_BESIDE_STATUS").pop()).toMatchObject({ state: "error" })
        h.engines.nemotron.segment({ text: "still here", startMs: 17000, endMs: 18000 })
        expect(sent("AI_TRANSCRIPT").pop()).toMatchObject({ text: "still here" })
        expect(sent("AI_STATUS").some(({ state }) => state === "error")).toBe(false)
    })
})
