import { afterEach, describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ steps: [] as string[] }))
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
            private engine: string
        ) {}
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
})
