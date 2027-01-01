import { describe, expect, it, vi } from "vitest"
import { QuickDriver } from "./QuickDriver"

// Hears one word per second of sound, named after the second it was said in.
function setup(listening?: { seconds: number; language: string }, tookMs = 0) {
    const recognize = vi.fn(async (samples: Float32Array) => {
        const tokens: string[] = []
        const timestamps: number[] = []
        if (tookMs) await new Promise((resolve) => setTimeout(resolve, tookMs))
        for (let i = 0; i < samples.length; i += 1600) {
            const said = Math.round(Math.abs(samples[i]) * 1000)
            if (!said || tokens[tokens.length - 1] === ` w${said}`) continue
            tokens.push(` w${said}`)
            timestamps.push(i / 16000)
        }
        return { tokens, timestamps }
    })
    const onWindow = vi.fn()
    const onSegment = vi.fn()
    const onError = vi.fn()
    const driver = new QuickDriver({ modelDir: "", recognizer: { recognize }, onWindow, onSegment, onError, ...(listening && { listening: { ...listening, recognizer: async () => ({ recognize }) } }) })
    const push = async (tenths: number, said: number) => {
        for (let i = 0; i < tenths; i++) {
            driver.pushAudio(new Uint8Array(new Int16Array(1600).fill(Math.round((said / 1000) * 32768)).buffer))
            await driver.settled()
        }
    }
    const heard = () => onWindow.mock.lastCall![0].words.map(({ text }: { text: string }) => text)
    return { driver, push, recognize, onWindow, onSegment, onError, heard }
}

describe("hearing speech as it is said", () => {
    it("answers at a short pause instead of waiting, and rests while nobody speaks", async () => {
        const { driver, push, onWindow, heard } = setup()
        await driver.start()
        await push(4, 316)
        expect(onWindow).not.toHaveBeenCalled()
        await push(3, 0)
        expect(onWindow).toHaveBeenCalledOnce()
        expect(onWindow.mock.lastCall![0].endMs).toBe(500)
        expect(heard()).toEqual(["w316"])
        await push(50, 0)
        expect(onWindow).toHaveBeenCalledOnce()
    })
    it("answers twice a second through unbroken speech, less often while a song is followed", async () => {
        const { driver, push, recognize } = setup()
        await driver.start()
        await push(60, 100)
        expect(recognize).toHaveBeenCalledTimes(12)
        driver.follow(true)
        await push(60, 100)
        expect(recognize).toHaveBeenCalledTimes(14)
        // a reference is being said
        driver.listenClosely()
        await push(10, 100)
        expect(recognize.mock.calls.length).toBeGreaterThan(20)
        await push(20, 100)
        recognize.mockClear()
        await push(29, 100)
        expect(recognize.mock.calls.length).toBeLessThan(3)
    })
    it("does not double a word that two listens time a little differently", async () => {
        const { driver, push, recognize, heard } = setup()
        await driver.start()
        const at = (words: [string, number][]) => ({ tokens: words.map(([text]) => ` ${text}`), timestamps: words.map(([, time]) => time) })
        const first: [string, number][] = [
            ["Psalms", 0.4],
            ["one", 1.34],
            ["one", 1.7]
        ]
        recognize.mockImplementation(async () => at(first))
        await push(50, 5)
        recognize.mockImplementation(async () => at(first.slice(1).map(([text, time]) => [text, time - 0.5])))
        await push(5, 5)
        const second: [string, number][] = [
            ["one", 0.42],
            ["one", 0.8],
            ["nine", 1.2]
        ]
        recognize.mockImplementation(async () => at(second))
        await push(5, 5) // the window now begins at one second
        expect(heard()).toEqual(["Psalms", "one", "one", "nine"])
    })
    it("keeps words that have left the short window, once each", async () => {
        const { driver, push, heard } = setup()
        await driver.start()
        for (let word = 101; word <= 112; word++) await push(10, word)
        expect(heard()).toEqual(Array.from({ length: 12 }, (_, i) => `w${101 + i}`))
    })
    it("writes what a second model hears, every word once", async () => {
        const { driver, push, onSegment } = setup({ seconds: 8, language: "ml" })
        await driver.start()
        for (let word = 101; word <= 130; word++) await push(10, word)
        await push(50, 0)
        await driver.stop()
        const text = onSegment.mock.calls.map(([segment]) => segment.text).join(" ")
        expect(text).toBe(Array.from({ length: 30 }, (_, i) => `w${101 + i}`).join(" "))
        expect(onSegment.mock.calls.every(([{ language }]) => language === "ml")).toBe(true)
    })
    it("rests between listens when a second model is not quick", async () => {
        const { driver, push, recognize, onError } = setup({ seconds: 8, language: "ml" }, 300)
        await driver.start()
        await push(60, 100)
        // three times as long as it takes, rather than twice a second
        expect(recognize.mock.calls.length).toBeLessThanOrEqual(7)
        expect(onError).not.toHaveBeenCalled()
    })
})
