import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { get } from "svelte/store"
vi.mock("./songRecognition.worker?worker&inline", () => ({
    default: function () {
        return new Worker("fixture")
    }
}))
vi.mock("../../IPC/main", () => ({ requestMain: vi.fn(async () => undefined) }))
vi.mock("../../stores", async () => {
    const { writable } = await import("svelte/store")
    return { activeProject: writable(null), projects: writable({}), showsCache: writable({}), ai: writable({ enabled: true }), aiSttStatus: writable({ state: "listening" }), sttTempDisabled: writable(false), categories: writable({}), shows: writable({}), textCache: writable({}) }
})
import { activeProject, projects, ai, aiSttStatus, categories, shows, showsCache, sttTempDisabled, textCache } from "../../stores"
import { songRecognition, songRecognitionController } from "./songRecognitionController"
class FakeWorker {
    static latest: FakeWorker
    onmessage: ((event: { data: any }) => void) | null = null
    onerror: (() => void) | null = null
    messages: any[] = []
    terminated = false
    constructor() {
        FakeWorker.latest = this
    }
    postMessage(message: any) {
        this.messages.push(message)
    }
    terminate() {
        this.terminated = true
    }
    reply(data: any) {
        this.onmessage?.({ data })
    }
}
function ready() {
    vi.advanceTimersByTime(150)
    const worker = FakeWorker.latest
    const message = worker.messages.at(-1)
    worker.reply({ type: "ready", revision: message.revision, count: message.documents.length })
    return worker
}
function result(worker: FakeWorker, message = worker.messages.at(-1)) {
    worker.reply({ type: "result", revision: message.revision, request: message.request, candidates: [{ id: "song", title: "Song", excerpt: "Words", score: 0.8 }] })
}
describe("song recognition worker lifecycle", () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.stubGlobal("Worker", FakeWorker)
        ai.update((a) => ({ ...a, enabled: true }))
        aiSttStatus.set({ state: "listening" })
        sttTempDisabled.set(false)
        activeProject.set(null)
        projects.set({})
        categories.set({ song: { name: "Songs", icon: "song" }, imported: { name: "Imported", icon: "song" } } as any)
        shows.set({ song: { name: "Song", category: "song" }, imported: { name: "Imported", category: "imported" }, sermon: { name: "Sermon", category: "converted" } } as any)
        showsCache.set({})
        textCache.set({ song: "He wont fail", imported: "Other lyrics here", sermon: "Sermon text" })
        songRecognitionController.configure(true)
    })
    afterEach(() => {
        songRecognitionController.configure(false)
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })
    it("indexes the full song library without an open project and excludes non-song presentations", () => {
        const worker = ready()
        expect(worker.messages[0].documents.map((d: any) => d.id)).toEqual(["song", "imported"])
        expect(worker.messages[0].preferredIds).toEqual([])
    })
    it("uses project songs as arrangement preferences while still indexing other library songs", () => {
        projects.set({ service: { shows: [{ id: "song" }] } } as any)
        activeProject.set("service")
        const worker = ready()
        expect(worker.messages[0].documents.map((d: any) => d.id)).toEqual(["song", "imported"])
        expect(worker.messages[0].preferredIds).toEqual(["song"])
    })
    it("keeps only the latest pending transcript and never publishes superseded work", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        const old = worker.messages.at(-1)
        songRecognitionController.receive({ text: "Other lyrics here" })
        songRecognitionController.receive({ text: "Fresh words now" })
        expect(worker.messages.filter((m) => m.type === "query")).toHaveLength(1)
        result(worker, old)
        expect(get(songRecognition).candidates).toEqual([])
        expect(worker.messages.at(-1).text).toContain("Fresh words now")
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        vi.advanceTimersByTime(12000)
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("ignores interim text and clears late worker responses when transcription stops", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "interim words here", interim: true })
        expect(worker.messages.filter((m) => m.type === "query")).toHaveLength(0)
        songRecognitionController.receive({ text: "final words here" })
        const job = worker.messages.at(-1)
        ai.update((a) => ({ ...a, enabled: false }))
        result(worker, job)
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("does not publish a result for a song deleted while matching", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "some final words" })
        const job = worker.messages.at(-1)
        shows.set({})
        result(worker, job)
        expect(get(songRecognition).candidates).toEqual([])
        vi.advanceTimersByTime(150)
        expect(worker.messages.at(-1).type).toBe("index")
        expect(worker.messages.at(-1).documents).toEqual([])
    })
    it("resolves live candidates to native layout slides using the same audio matcher", async () => {
        showsCache.set({ song: { settings: { activeLayout: "layout" }, slides: { chorus: { items: [{ type: "text", lines: [{ text: [{ value: "He wont fail" }] }] }] } }, layouts: { layout: { slides: [{ id: "chorus" }] } } } } as any)
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail", endMs: 12000 })
        const job = worker.messages.at(-1)
        worker.reply({ type: "result", revision: job.revision, request: job.request, transcript: "He wont fail", candidates: [{ id: "song", title: "Song", score: 0.8, excerpt: "He wont fail" }] })
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
        expect(get(songRecognition).candidates[0].slide).toMatchObject({ id: "chorus", layoutId: "layout", index: 0 })
    })
    it("keeps the index when only usage metadata changes and clears suggestions on capture failure", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        shows.update((all) => ({ ...all, song: { ...all.song, timestamps: { created: 0, modified: 0, used: 20 } } }))
        vi.advanceTimersByTime(150)
        expect(worker.messages.filter((m) => m.type === "index")).toHaveLength(1)
        expect(get(songRecognition).candidates).toHaveLength(1)
        aiSttStatus.set({ state: "error" })
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("terminates work when disabled and ignores results from an old worker", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "some final words" })
        const job = worker.messages.at(-1)
        songRecognitionController.configure(false)
        result(worker, job)
        expect(worker.terminated).toBe(true)
        expect(get(songRecognition).status).toBe("off")
        expect(get(songRecognition).candidates).toEqual([])
    })
})
