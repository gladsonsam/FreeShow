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
            _error: any,
            _interim: any,
            private engine: string,
            window: any
        ) {
            h.engines[engine] = { segment, window, interim: _interim }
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
})
