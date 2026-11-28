import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventEmitter } from "node:events"
const h = vi.hoisted(() => ({ send: vi.fn(), children: [] as any[], ready: true }))
vi.mock("electron", async () => {
    const { EventEmitter } = await import("node:events")
    return {
        utilityProcess: {
            fork: () => {
                const child: any = new EventEmitter()
                child.postMessage = vi.fn()
                child.kill = vi.fn()
                h.children.push(child)
                return child
            }
        }
    }
})
vi.mock("node:fs/promises", () => ({ default: { stat: async () => ({ isFile: () => true }), readFile: async () => JSON.stringify(["song", { settings: { activeLayout: "layout" }, slides: { s: { items: [{ type: "text", lines: [{ text: [{ value: "we cry holy holy holy is the lamb" }] }] }] } }, layouts: { layout: { slides: [{ id: "s" }] } } }]) } }))
vi.mock("../../IPC/main", () => ({ sendToMain: h.send }))
vi.mock("../../data/store", () => ({ getStore: () => ({ song: { name: "We Fall Down" } }) }))
vi.mock("../../utils/files", () => ({ getDataFolderPath: () => "/fixture/Shows" }))
vi.mock("../../streaming/ffmpegManager", () => ({ resolveFfmpegPath: async () => "/ffmpeg" }))
vi.mock("../setup/LocalModelManager", () => ({ LocalModelManager: { getStatus: async () => ({ ready: h.ready }), getModelDir: (id: string) => `/models/${id}` } }))
import { AudioLyricsReplayManager } from "./AudioLyricsReplayManager"
const request = { clientId: "client-one", file: "/fixture/song.mp3", engine: "whisper" as const, language: "en", documents: [{ id: "song", title: "We Fall Down", text: "we cry holy holy holy is the lamb" }] }
const settle = async () => {
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
}
describe("app recording import session", () => {
    beforeEach(() => {
        h.children = []
        h.send.mockClear()
        h.ready = true
    })
    afterEach(() => AudioLyricsReplayManager.stop())
    it("starts an isolated decoder with the actual file, model, and library and resolves song slides", async () => {
        const result = await AudioLyricsReplayManager.start(request)
        expect(result.sessionId).toBeTruthy()
        const child: EventEmitter & any = h.children[0]
        expect(child.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "replay", file: request.file, engine: "whisper", modelDir: "/models/lyrics-whisper" }))
        child.emit("message", { type: "event", event: { audioMs: 12000, transcript: "we cry holy holy holy is the lamb", evidence: "we cry holy holy holy is the lamb", continuityApplied: false, candidates: [{ id: "song", title: "We Fall Down", excerpt: "", score: 0.9, slide: null }] } })
        child.emit("message", { type: "complete", processedMs: 12000 })
        await settle()
        const updates = h.send.mock.calls.map((call) => call[1])
        expect(updates.find((u) => u.event)?.event.candidates[0].slide).toMatchObject({ id: "s", index: 0, layoutId: "layout" })
        expect(updates.at(-1)).toMatchObject({ state: "complete", clientId: "client-one" })
        expect(child.kill).toHaveBeenCalled()
    })
    it("does not start a second job or publish cancelled-session results", async () => {
        await AudioLyricsReplayManager.start(request)
        const child = h.children[0]
        expect(await AudioLyricsReplayManager.start(request)).toHaveProperty("error")
        AudioLyricsReplayManager.stop()
        h.send.mockClear()
        child.emit("message", { type: "progress", processedMs: 30000 })
        await settle()
        expect(h.send).not.toHaveBeenCalled()
    })
    it("reports missing recognition weights instead of pretending to process audio", async () => {
        h.ready = false
        expect(await AudioLyricsReplayManager.start(request)).toHaveProperty("error")
        expect(h.children).toHaveLength(0)
    })
})
