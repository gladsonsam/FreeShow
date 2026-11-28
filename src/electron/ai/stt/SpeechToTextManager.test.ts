import { afterEach, describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ steps: [] as string[] }))
vi.mock("../../IPC/main", () => ({ sendToMain: vi.fn() }))
vi.mock("../setup/LocalModelManager", () => ({ LocalModelManager: { getStatus: async () => ({ ready: true }) } }))
vi.mock("./models/NemotronTranscriber", () => ({
    NemotronTranscriber: class {
        constructor(
            _options: any,
            _segment: any,
            _error: any,
            _interim: any,
            private engine: string
        ) {}
        async start() {
            h.steps.push(`start:${this.engine}`)
        }
        async stop() {
            h.steps.push(`stop:${this.engine}`)
        }
        pushAudio() {}
    }
}))
import { SpeechToText } from "./SpeechToTextManager"
describe("shared song and scripture recognizer", () => {
    afterEach(() => {
        SpeechToText.stop()
        h.steps = []
    })
    it("stops the previous engine before starting the selected one", async () => {
        await SpeechToText.listen("nemotron", {})
        await SpeechToText.listen("lyrics-whisper", {})
        expect(h.steps).toEqual(["start:nemotron", "stop:nemotron", "start:whisper"])
        expect(SpeechToText.transcriberEngine).toBeTruthy()
    })
})
