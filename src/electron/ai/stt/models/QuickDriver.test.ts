import { describe, expect, it, vi } from "vitest"
import { QuickDriver } from "./QuickDriver"

// Hears one word per second of sound, named after the second it was said in.
function setup() {
    const recognize = vi.fn(async (samples: Float32Array) => {
        const tokens: string[] = []
        const timestamps: number[] = []
        for (let i = 0; i < samples.length; i += 1600) {
            const said = Math.round(Math.abs(samples[i]) * 1000)
            if (!said || tokens[tokens.length - 1] === ` w${said}`) continue
            tokens.push(` w${said}`)
            timestamps.push(i / 16000)
        }
        return { tokens, timestamps }
    })
    const onWindow = vi.fn()
    const driver = new QuickDriver({ modelDir: "", recognizer: { recognize }, onWindow, onSegment: () => {}, onError: () => {} })
    const push = async (tenths: number, said: number) => {
        for (let i = 0; i < tenths; i++) {
            driver.pushAudio(new Uint8Array(new Int16Array(1600).fill(Math.round((said / 1000) * 32768)).buffer))
            await driver.settled()
        }
    }
    const heard = () => onWindow.mock.lastCall![0].words.map(({ text }: { text: string }) => text)
    return { driver, push, recognize, onWindow, heard }
}

describe("hearing speech as it is said", () => {
    it("answers at a short pause instead of waiting, and rests while nobody speaks", async () => {
        const { driver, push, onWindow, heard } = setup()
        await driver.start()
        await push(7, 316)
        expect(onWindow).not.toHaveBeenCalled()
        await push(3, 0)
        expect(onWindow).toHaveBeenCalledOnce()
        expect(onWindow.mock.lastCall![0].endMs).toBe(1000)
        expect(heard()).toEqual(["w316"])
        await push(50, 0)
        expect(onWindow).toHaveBeenCalledOnce()
    })
    it("answers every second through unbroken speech, less often while a song is followed", async () => {
        const { driver, push, recognize } = setup()
        await driver.start()
        await push(60, 100)
        expect(recognize).toHaveBeenCalledTimes(6)
        driver.follow(true)
        await push(60, 100)
        expect(recognize).toHaveBeenCalledTimes(9)
    })
    it("keeps words that have left the short window, once each", async () => {
        const { driver, push, heard } = setup()
        await driver.start()
        for (let word = 101; word <= 112; word++) await push(10, word)
        expect(heard()).toEqual(Array.from({ length: 12 }, (_, i) => `w${101 + i}`))
    })
})
