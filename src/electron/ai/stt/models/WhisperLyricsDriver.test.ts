import { describe, expect, it, vi } from "vitest"
const h = vi.hoisted(() => ({ config: null as any, lengths: [] as number[], options: [] as string[][] }))
const sherpa = {
    OfflineRecognizer: class {
        constructor(config: any) {
            h.config = config
        }
        createStream() {
            return { setOption: (k: string, v: string) => h.options.push([k, v]), acceptWaveform: ({ samples }: { samples: Float32Array }) => h.lengths.push(samples.length) }
        }
        decode() {}
        getResult() {
            return { text: "He won't he won't he won't" }
        }
    }
}
import { WhisperLyricsDriver } from "./WhisperLyricsDriver"
describe("singing recognizer audio windows", () => {
    it("advances source time and discards a partial window when overloaded audio is skipped", async () => {
        const onSegment = vi.fn()
        const driver = new WhisperLyricsDriver({ modelDir: "/models", sherpa, onSegment, onError: () => {} })
        await driver.start()
        const block = new Uint8Array(3200)
        new Int16Array(block.buffer).fill(1000)
        for (let i = 0; i < 10; i++) driver.pushAudio(block)
        driver.skipAudio(32000)
        for (let i = 0; i < 120; i++) driver.pushAudio(block)
        expect(onSegment).toHaveBeenCalledWith(expect.objectContaining({ startMs: 3000, endMs: 15000 }))
        await driver.stop()
    })
    it("uses the pinned local ONNX files, bounded decode options and causal audio timestamps", async () => {
        h.lengths = []
        h.options = []
        const onSegment = vi.fn()
        const driver = new WhisperLyricsDriver({ modelDir: "/models", language: "en", sherpa, onSegment, onError: () => {} })
        await driver.start()
        const block = new Uint8Array(3200)
        new Int16Array(block.buffer).fill(1000)
        for (let i = 0; i < 119; i++) driver.pushAudio(block)
        expect(onSegment).not.toHaveBeenCalled()
        driver.pushAudio(block)
        expect(onSegment).toHaveBeenCalledWith(expect.objectContaining({ startMs: 0, endMs: 12000, text: "He won't he won't he won't" }))
        expect(h.config.modelConfig.whisper.encoder).toBe("/models/medium-encoder.int8.onnx")
        expect(h.config.modelConfig.whisper.tailPaddings).toBe(300)
        expect(h.options).toContainEqual(["max_tokens_per_second", "4"])
        driver.pushAudio(new Uint8Array([1, 0]))
        await driver.stop()
        expect(h.lengths).toEqual([192000])
    })
})
