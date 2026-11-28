import { describe, expect, it } from "vitest"
import { micPacketBytes } from "./micPacket"
describe("shared microphone worklet packets", () => {
    it("preserves actual signed PCM bytes from upstream's buffer-and-level messages", () => {
        const samples = new Int16Array([-32768, -1000, 0, 1000, 32767])
        const bytes = new Uint8Array(samples.buffer)
        const actual = micPacketBytes({ buffer: bytes, level: 0.7 })!
        expect(actual).toBe(bytes)
        expect([...new Int16Array(actual.buffer, actual.byteOffset, actual.byteLength / 2)]).toEqual([...samples])
    })
    it("supports legacy byte packets and rejects empty, odd-length or invalid input", () => {
        const bytes = new Uint8Array([1, 0])
        expect(micPacketBytes(bytes)).toBe(bytes)
        expect(micPacketBytes(bytes.buffer)).toEqual(bytes)
        for (const packet of [null, {}, { buffer: {} }, new Uint8Array(0), new Uint8Array([1])]) expect(micPacketBytes(packet)).toBeNull()
    })
})
