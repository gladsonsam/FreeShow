import { mkdtempSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { AudioLog } from "./AudioLog"

describe("recognizer audio log", () => {
    it("writes a playable WAV per recording and notes when each one starts", () => {
        const directory = mkdtempSync(path.join(os.tmpdir(), "freeshow-audio-"))
        const records: { type: string; data: any }[] = []
        const log = new AudioLog(path.join(directory, "service.jsonl"), (type, data) => records.push({ type, data }))
        const second = new Uint8Array(32000).fill(7)
        log.push(second)

        // switched off before closing: the sound so far is already on disk
        const file = path.join(directory, "service-1.wav")
        expect(readFileSync(file)).toHaveLength(44 + 32000)

        log.push(second.subarray(0, 3200))
        log.close()
        const wav = readFileSync(file)
        expect(wav.readUInt32LE(40)).toBe(35200)
        expect(wav).toHaveLength(44 + 35200)

        log.push(second)
        log.close()
        expect(records.map((r) => [r.type, r.data.file, r.data.samples])).toEqual([
            ["audio_file_start", "service-1.wav", undefined],
            ["audio_file_end", "service-1.wav", 17600],
            ["audio_file_start", "service-2.wav", undefined],
            ["audio_file_end", "service-2.wav", 16000]
        ])
    })
})
