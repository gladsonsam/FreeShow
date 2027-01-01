import { describe, expect, it, vi } from "vitest"
vi.mock("../../setup/models/lyricsFollower", () => ({ LyricsFollowerSetupManager: {} }))
vi.mock("../../setup/LocalModelManager", () => ({ LocalModelManager: { getModelDir: () => "/models", getEngineDir: () => "/runtime" } }))
vi.mock("../../setup/sherpa-onnx", () => ({}))
vi.mock("../../setup/models/pinnedModel", () => ({ RUNTIMES: { "sherpa-onnx": { isReady: () => true } } }))
vi.mock("../../setup/models/nemotron", () => ({ NemotronSetupManager: {} }))
vi.mock("../../setup/models/lyricsWhisper", () => ({ LyricsWhisperSetupManager: {} }))
vi.mock("../../setup/models/quickListening", () => ({ QuickListeningSetupManager: {} }))
vi.mock("../../setup/models/parakeet", () => ({ ParakeetSetupManager: {} }))
vi.mock("../../setup/models/languageModels", () => ({
    languageModel: () => null,
    languageModelSetup: () => null
}))
import { NemotronTranscriber } from "./NemotronTranscriber"

describe("transcription yields to video playback", () => {
    it("kills active decoding immediately without flushing queued audio", async () => {
        const transcriber = new NemotronTranscriber({}, vi.fn(), vi.fn())
        const child = { kill: vi.fn(), postMessage: vi.fn() }
        Object.assign(transcriber, { child })
        await transcriber.stop(true)
        expect(child.kill).toHaveBeenCalledOnce()
        expect(child.postMessage).not.toHaveBeenCalled()
        expect(transcriber.pushAudio(new Uint8Array(320))).toBe(false)
    })
    it("never falls back to blocking the main process when a worker cannot start", async () => {
        const transcriber = new NemotronTranscriber({}, vi.fn(), vi.fn())
        vi.spyOn(transcriber as any, "startWorker").mockResolvedValue(false)
        await expect(transcriber.start()).rejects.toThrow("Could not start the transcription process")
    })
    it("does not restart inference if stopped while the worker was loading", async () => {
        const transcriber = new NemotronTranscriber({}, vi.fn(), vi.fn())
        let finish!: (ready: boolean) => void
        vi.spyOn(transcriber as any, "startWorker").mockImplementation(
            () =>
                new Promise<boolean>((resolve) => {
                    finish = resolve
                })
        )
        const starting = transcriber.start()
        await transcriber.stop(true)
        finish(false)
        await expect(starting).resolves.toBe(false)
    })
})
