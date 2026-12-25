import fs from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HeardWindow } from "../sttHelper"
import { letterCosts, LyricsDriver } from "./LyricsDriver"
import { lyricsFeatures } from "./lyricsFeatures"

async function setup() {
    vi.spyOn(fs, "readFileSync").mockReturnValue('{"<blank>":0,"|":1,"a":2}')
    const run = vi.fn(async ({ features }: any) => ({ logits: { data: new Float32Array(features.dims[1] * 3), dims: [1, features.dims[1], 3] } }))
    const onnx = {
        InferenceSession: { create: async () => ({ run }) },
        Tensor: class {
            constructor(
                public type: string,
                public data: any,
                public dims: number[]
            ) {}
        }
    }
    const windows: HeardWindow[] = []
    const driver = new LyricsDriver({ modelDir: "/models", onnx, onSegment: () => {}, onError: () => {}, onWindow: (window) => windows.push(window) })
    await driver.start()
    const seconds = async (count: number) => {
        for (let i = 0; i < count * 10; i++) {
            driver.pushAudio(new Uint8Array(new Int16Array(1600).fill(i % 7).buffer))
            await driver.settled()
        }
    }
    return { driver, windows, seconds, run }
}
afterEach(() => vi.restoreAllMocks())

describe("listening for letters", () => {
    it("tells how much less likely each letter was than the best", () => {
        expect([...letterCosts(Float32Array.of(-0.1, -1.1, -40, -3, -0.5, -1), 3)]).toEqual([0, 20, 255, 50, 0, 10])
    })
    it("works only while there is a song to follow", async () => {
        const { driver, windows, seconds, run } = await setup()
        await seconds(10)
        expect(run).not.toHaveBeenCalled()
        driver.follow(true)
        await driver.settled()
        await seconds(4)
        expect(windows.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
            [2000, 10000],
            [4000, 12000],
            [6000, 14000]
        ])
        expect(windows[0].letters!.alphabet).toEqual(["<blank>", "|", "a"])
        driver.follow(false)
        await seconds(6)
        expect(windows).toHaveLength(3)
    })
    it("starts again after lost audio, on the right clock", async () => {
        const { driver, windows, seconds } = await setup()
        driver.follow(true)
        await seconds(3)
        driver.skipAudio(16000 * 10)
        await seconds(4)
        expect(windows.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([[13000, 17000]])
    })
    it("takes the sound that waited during a slow listen before listening again", async () => {
        const { driver, windows } = await setup()
        driver.follow(true)
        for (let i = 0; i < 70; i++) driver.pushAudio(new Uint8Array(3200)) // 7 seconds at once
        await driver.settled()
        expect(windows.map(({ endMs }) => endMs)).toEqual([7000])
    })
    it("gives every mel band the same loudness and spread", () => {
        const { data, frames } = lyricsFeatures(Float32Array.from({ length: 32000 }, (_, i) => Math.sin(i * i * 0.0001)))
        expect(frames).toBe(99)
        const band = Array.from({ length: 198 }, (_, i) => data[i * 80 + 30])
        expect(band.reduce((a, b) => a + b, 0) / 198).toBeCloseTo(0, 3)
        expect(band.reduce((a, b) => a + b * b, 0) / 197).toBeCloseTo(1, 3)
    })
})
