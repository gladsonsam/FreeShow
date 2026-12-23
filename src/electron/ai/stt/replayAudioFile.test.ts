import { describe, expect, it, vi } from "vitest"
import { EventEmitter } from "node:events"
import { Readable } from "node:stream"
const h = vi.hoisted(() => ({ blocks: [] as number[], stopped: 0, killed: 0, args: [] as string[] }))
vi.mock("./models/NemotronDriver", () => ({
    NemotronDriver: class {
        async start() {}
        pushAudio(block: Uint8Array) {
            h.blocks.push(block.length)
        }
        async stop() {
            h.stopped++
        }
    }
}))
vi.mock("./models/WhisperLyricsDriver", () => ({ WhisperLyricsDriver: class {} }))
vi.mock("node:child_process", () => ({
    spawn: (_bin: string, args: string[]) => {
        h.args = args
        const child: any = new EventEmitter()
        child.stdout = Readable.from([Buffer.alloc(4000), Buffer.alloc(2602)])
        child.stderr = new EventEmitter()
        child.kill = () => {
            h.killed++
            return true
        }
        child.stdout.on("end", () => child.emit("close", 0))
        return child
    }
}))
import { replayAudioFile } from "./replayAudioFile"
describe("recording decode into production recognizer", () => {
    it("feeds exact 100ms signed-int16 blocks and the final remainder without dropping samples", async () => {
        h.blocks = []
        h.stopped = 0
        h.killed = 0
        const result = await replayAudioFile({ file: "/audio/source.mp3", modelDir: "/models", onSegment: () => {} })
        expect(h.blocks).toEqual([3200, 3200, 202])
        expect(result.processedMs).toBeCloseTo(206.3125)
        expect(h.args).toContain("s16le")
        expect(h.args).not.toContain("-af")
        expect(h.args).not.toContain("-y")
        expect(h.stopped).toBeGreaterThan(0)
        expect(h.killed).toBeGreaterThan(0)
    })
    it("stops a cancelled replay before feeding any audio", async () => {
        h.blocks = []
        const abort = new AbortController()
        abort.abort()
        await expect(replayAudioFile({ file: "/audio/source.mp3", modelDir: "/models", signal: abort.signal, onSegment: () => {} })).rejects.toThrow("cancelled")
        expect(h.blocks).toEqual([])
    })
})
