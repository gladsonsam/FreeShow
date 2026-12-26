import { describe, expect, it, vi } from "vitest"
import { ParakeetDriver, tokenWords } from "./ParakeetDriver"

// Hears one word per second, named after the second it was said in.
function setup() {
    const lengths: number[] = []
    let heardFrom = 0
    const sherpa = {
        OfflineRecognizer: class {
            createStream() {
                return {
                    acceptWaveform: ({ samples }: { samples: Float32Array }) => {
                        lengths.push(samples.length)
                        heardFrom = Math.round(samples[0] * 32768)
                    }
                }
            }
            decode() {}
            getResult() {
                const seconds = Array.from({ length: lengths[lengths.length - 1] / 16000 }, (_, i) => i)
                return { tokens: seconds.map((i) => ` w${heardFrom + i}`), timestamps: seconds }
            }
        }
    }
    const onSegment = vi.fn()
    const onWindow = vi.fn()
    const driver = new ParakeetDriver({ modelDir: "/models", sherpa, onSegment, onWindow, onError: () => {} })
    const second = (n: number) => driver.pushAudio(new Uint8Array(new Int16Array(16000).fill(n).buffer))
    return { driver, second, lengths, onSegment, onWindow }
}

describe("overlapping speech windows", () => {
    it("joins word pieces and keeps the time each word was finished", () => {
        expect(tokenWords([" Beth", "lehem", " and", ","], [1, 1.5, 2, 2.1], 10000)).toEqual([
            { text: "Bethlehem", atMs: 11500 },
            { text: "and,", atMs: 12100 }
        ])
    })
    it("reports what it hears every three seconds, from the last twelve", async () => {
        const { driver, second, lengths, onWindow } = setup()
        await driver.start()
        for (let n = 1; n <= 30; n++) second(n)
        expect(onWindow.mock.calls.map(([window]) => window.endMs)).toEqual([3000, 6000, 9000, 12000, 15000, 18000, 21000, 24000, 27000, 30000])
        expect(Math.max(...lengths)).toBe(12 * 16000)
        expect(onWindow.mock.calls[9][0]).toMatchObject({ startMs: 18000, words: expect.arrayContaining([{ text: "w30", atMs: 29000 }]) })
    })
    it("sends every word once as final text", async () => {
        const { driver, second, onSegment } = setup()
        await driver.start()
        for (let n = 1; n <= 31; n++) second(n)
        await driver.stop()
        const said = onSegment.mock.calls.map(([segment]) => segment.text).join(" ")
        expect(said).toBe(Array.from({ length: 31 }, (_, i) => `w${i + 1}`).join(" "))
        const times = onSegment.mock.calls.map(([segment]) => [segment.startMs, segment.endMs])
        times.slice(1).forEach(([start], i) => expect(start).toBe(times[i][1]))
    })
    it("hears every sound once when that will do", async () => {
        const { driver, second, onWindow } = setup()
        await driver.start()
        for (let n = 1; n <= 12; n++) second(n)
        driver.easeOff(true)
        for (let n = 13; n <= 36; n++) second(n)
        expect(onWindow.mock.calls.map(([{ startMs, endMs }]) => [startMs, endMs]).slice(4)).toEqual([
            [12000, 24000],
            [24000, 36000]
        ])
    })
    it("starts again after lost audio, on the right clock", async () => {
        const { driver, second, onWindow } = setup()
        await driver.start()
        for (let n = 1; n <= 4; n++) second(n)
        driver.skipAudio(16000 * 10)
        for (let n = 15; n <= 17; n++) second(n)
        expect(onWindow).toHaveBeenLastCalledWith(expect.objectContaining({ startMs: 14000, endMs: 17000 }))
    })
})
