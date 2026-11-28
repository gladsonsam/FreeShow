import { describe, expect, it, vi } from "vitest"
import { LiveAudioQueue } from "./liveAudioQueue"
describe("live singing audio backpressure", () => {
    it("sends one block until acknowledged instead of flooding a busy recognizer", () => {
        const send = vi.fn(),
            queue = new LiveAudioQueue(send)
        queue.push(new Uint8Array(3200))
        queue.push(new Uint8Array(3200))
        expect(send).toHaveBeenCalledTimes(1)
        queue.acknowledge()
        expect(send).toHaveBeenCalledTimes(2)
    })
    it("bounds backlog and reports dropped source samples so timestamps remain honest", () => {
        const send = vi.fn(),
            queue = new LiveAudioQueue(send, 6400)
        queue.push(new Uint8Array(3200))
        for (let i = 1; i <= 4; i++) queue.push(new Uint8Array(3200).fill(i))
        queue.acknowledge()
        expect(send.mock.calls[1][0][0]).toBe(3)
        expect(send.mock.calls[1][1]).toBe(3200)
        queue.acknowledge()
        expect(send.mock.calls[2][0][0]).toBe(4)
        expect(send.mock.calls[2][1]).toBe(0)
        queue.clear()
        queue.acknowledge()
        expect(send).toHaveBeenCalledTimes(3)
    })
})
