import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { get } from "svelte/store"
vi.mock("./songRecognition.worker?worker&inline", () => ({
    default: function () {
        return new Worker("fixture")
    }
}))
vi.mock("../../IPC/main", () => ({ sendMain: vi.fn() }))
vi.mock("../../training/events", () => ({ logTrainingEvent: vi.fn() }))
vi.mock("../../stores", async () => {
    const { writable } = await import("svelte/store")
    return { activeProject: writable(null), outputs: writable({}), projects: writable({}), showsCache: writable({}), ai: writable({ enabled: true }), aiSttStatus: writable({ state: "listening" }), sttTempDisabled: writable(false), categories: writable({}), shows: writable({}), textCache: writable({}) }
})
import { activeProject, outputs, projects, ai, aiSttStatus, categories, shows, showsCache, sttTempDisabled, textCache } from "../../stores"
import { sendMain } from "../../IPC/main"
import { logTrainingEvent } from "../../training/events"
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
    const message = sent(worker, "index").at(-1)
    worker.reply({ type: "ready", revision: message.revision, count: message.documents.length })
    return worker
}
const sent = (worker: FakeWorker, type: string) => worker.messages.filter((message) => message.type === type)
function result(worker: FakeWorker, message = sent(worker, "query").at(-1)) {
    worker.reply({ type: "result", revision: message.revision, request: message.request, advice: { reason: "suggested", suggestion: { id: "song", title: "Song", excerpt: "Words", score: 0.8 }, predicted: null, top: null } })
}
const project = (index: number, id = "song") =>
    outputs.set({
        main: {
            enabled: true,
            active: true,
            out: { slide: { id, layout: "layout", index } }
        }
    } as any)
describe("song recognition worker lifecycle", () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.stubGlobal("Worker", FakeWorker)
        ai.update((a) => ({ ...a, enabled: true }))
        aiSttStatus.set({ state: "listening" })
        sttTempDisabled.set(false)
        activeProject.set(null)
        projects.set({})
        outputs.set({})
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
    it("leaves the button to the verses while a passage is read, for songs found by sound", () => {
        const worker = ready()
        songRecognitionController.receiveSound({ text: "a psalm", endMs: 1000 })
        expect(sent(worker, "query").at(-1)).toMatchObject({ sound: true, isReading: false })
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        songRecognitionController.setReading()
        expect(get(songRecognition).candidates).toHaveLength(0)
        songRecognitionController.receiveSound({ text: "a psalm", endMs: 2000 })
        expect(sent(worker, "query").at(-1).isReading).toBe(true)
        worker.reply({ type: "result", revision: sent(worker, "query").at(-1).revision, request: sent(worker, "query").at(-1).request, advice: null })
        vi.advanceTimersByTime(21000)

        songRecognitionController.receive({ text: "the words of a song", endMs: 23000 })
        result(worker)
        songRecognitionController.setReading()
        expect(get(songRecognition).candidates).toHaveLength(1)
        vi.advanceTimersByTime(21000)
    })
    it("indexes the full song library without an open project and excludes non-song presentations", () => {
        const worker = ready()
        expect(sent(worker, "index")[0].documents.map((d: any) => d.id)).toEqual(["song", "imported"])
        expect(sent(worker, "index")[0].preferredIds).toEqual([])
    })
    it("uses project songs as arrangement preferences while still indexing other library songs", () => {
        projects.set({ service: { shows: [{ id: "song" }] } } as any)
        activeProject.set("service")
        const worker = ready()
        expect(sent(worker, "index")[0].documents.map((d: any) => d.id)).toEqual(["song", "imported"])
        expect(sent(worker, "index")[0].preferredIds).toEqual(["song"])
    })
    it("keeps only the latest pending transcript and expires what it published", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        const old = sent(worker, "query").at(-1)
        songRecognitionController.receive({ text: "Other lyrics here" })
        songRecognitionController.receive({ text: "Fresh words now" })
        expect(worker.messages.filter((m) => m.type === "query")).toHaveLength(1)
        result(worker, old)
        expect(sent(worker, "query")).toHaveLength(2)
        expect(sent(worker, "query").at(-1).text).toBe("Fresh words now")
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        vi.advanceTimersByTime(25000)
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("ignores interim text and clears late worker responses when transcription stops", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "interim words here", interim: true })
        expect(worker.messages.filter((m) => m.type === "query")).toHaveLength(0)
        songRecognitionController.receive({ text: "final words here" })
        const job = sent(worker, "query").at(-1)
        ai.update((a) => ({ ...a, enabled: false }))
        result(worker, job)
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("does not publish a result for a song deleted while matching", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "some final words" })
        const job = sent(worker, "query").at(-1)
        shows.set({})
        result(worker, job)
        expect(get(songRecognition).candidates).toEqual([])
        vi.advanceTimersByTime(150)
        expect(sent(worker, "index").at(-1).documents).toEqual([])
    })
    it("tells the matcher which slide is on screen, only when it changes", () => {
        showsCache.set({ song: { settings: { activeLayout: "layout" }, slides: { chorus: { items: [{ type: "text", lines: [{ text: [{ value: "He wont fail" }] }] }] } }, layouts: { layout: { slides: [{ id: "chorus" }] } } } } as any)
        const worker = ready()
        project(0)
        project(0)
        const live = sent(worker, "live").filter((message) => message.live)
        expect(live).toHaveLength(1)
        expect(live[0].live).toMatchObject({ id: "song", index: 0, slides: [{ id: "chorus", text: "He wont fail" }] })
        outputs.set({})
        expect(sent(worker, "live").at(-1).live).toBeNull()
    })
    it("removes a suggestion once the operator puts that song up, and records the outcome", () => {
        showsCache.set({ song: { settings: { activeLayout: "layout" }, slides: {}, layouts: { layout: { slides: [] } } } } as any)
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        project(0)
        expect(get(songRecognition).candidates).toEqual([])
        expect(logTrainingEvent).toHaveBeenLastCalledWith("song_suggestion_response", { showId: "song", response: "shown" })
    })
    it("drops a late result for the song that is already up", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        project(0)
        result(worker)
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("passes a dismissal on so the song is not offered again", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        result(worker)
        songRecognitionController.dismiss("song")
        expect(get(songRecognition).candidates).toEqual([])
        expect(sent(worker, "dismiss")).toEqual([{ type: "dismiss", id: "song" }])
    })
    it("shows slide hints until the operator moves, but keeps offering words from another arrangement", () => {
        const worker = ready()
        const heard = (hint: any) => {
            songRecognitionController.receiveWindow({ words: [{ text: "He", atMs: 0 }], startMs: 0, endMs: 12000 })
            const { revision, request } = sent(worker, "query").at(-1)
            return () => worker.reply({ type: "result", revision, request, advice: null, hint })
        }
        const next = { showId: "song", layoutId: "layout", index: 1, text: "Next", otherLayout: false }
        const missing = { showId: "song", layoutId: "full", index: 0, text: "Verse", otherLayout: true }
        showsCache.set({ song: { settings: { activeLayout: "layout" }, slides: {}, layouts: { layout: { slides: [] } } } } as any)
        project(0)
        heard(next)()
        expect(get(songRecognition).hint).toEqual(next)
        songRecognitionController.receive({ text: "the same words again" })
        expect(sent(worker, "query")).toHaveLength(1)
        const late = heard(next)
        project(1)
        expect(get(songRecognition).hint).toBeNull()
        late()
        expect(get(songRecognition).hint).toBeNull()

        heard(missing)()
        heard(null)()
        project(0)
        expect(get(songRecognition).hint).toEqual(missing)
        songRecognitionController.dismissHint()
        heard(missing)()
        expect(get(songRecognition).hint).toBeNull()
        heard(next)()
        vi.advanceTimersByTime(12000)
        expect(get(songRecognition).hint).toBeNull()
    })
    it("measures decoding delay from the audio clock", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "first words here", endMs: 12000 })
        result(worker)
        vi.advanceTimersByTime(15000)
        songRecognitionController.receive({ text: "late words here", endMs: 24000 })
        expect(sent(worker, "query").map((message) => message.latencyMs)).toEqual([5000, 8000])
    })
    it("keeps the index when only usage metadata changes and clears suggestions on capture failure", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "He wont fail" })
        result(worker)
        expect(get(songRecognition).candidates).toHaveLength(1)
        shows.update((all) => ({ ...all, song: { ...all.song, timestamps: { created: 0, modified: 0, used: 20 } } }))
        vi.advanceTimersByTime(150)
        expect(sent(worker, "index")).toHaveLength(1)
        expect(get(songRecognition).candidates).toHaveLength(1)
        aiSttStatus.set({ state: "error" })
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("terminates work when disabled and ignores results from an old worker", () => {
        const worker = ready()
        songRecognitionController.receive({ text: "some final words" })
        const job = sent(worker, "query").at(-1)
        songRecognitionController.configure(false)
        result(worker, job)
        expect(worker.terminated).toBe(true)
        expect(get(songRecognition).status).toBe("off")
        expect(get(songRecognition).candidates).toEqual([])
    })
    it("listens for letters only while a song is on screen", () => {
        const show = { settings: { activeLayout: "layout" }, slides: {}, layouts: { layout: { slides: [] } } }
        showsCache.set({ song: show, sermon: show } as any)
        ready()
        vi.mocked(sendMain).mockClear()
        project(0, "sermon")
        expect(sendMain).not.toHaveBeenCalled()
        project(0)
        project(1)
        outputs.set({})
        expect(vi.mocked(sendMain).mock.calls.map(([, data]) => data)).toEqual([{ follow: true }, { follow: false }])
    })
    it("answers letters before words, and keeps the followed mark when words say nothing", () => {
        showsCache.set({ song: { settings: { activeLayout: "layout" }, slides: {}, layouts: { layout: { slides: [] } } } } as any)
        project(0)
        const worker = ready()
        songRecognitionController.receiveWindow({ words: [{ text: "He", atMs: 100 }], startMs: 0, endMs: 3000 })
        songRecognitionController.receiveWindow({ words: [], letters: { alphabet: [], costs: new Uint8Array() }, startMs: 0, endMs: 4000, latencyMs: 700 })
        const words = sent(worker, "query").at(-1)
        worker.reply({ type: "result", revision: words.revision, request: words.request, advice: null })
        const letters = sent(worker, "query").at(-1)
        expect(letters).toMatchObject({ letters: {}, endMs: 4000, latencyMs: 1000 })
        const hint = { showId: "song", layoutId: "layout", index: 1, text: "Next", otherLayout: false }
        worker.reply({ type: "result", revision: letters.revision, request: letters.request, advice: null, hint, followed: true })
        expect(get(songRecognition).hint).toEqual(hint)
        songRecognitionController.receiveWindow({ words: [], startMs: 0, endMs: 6000 })
        const quiet = sent(worker, "query").at(-1)
        worker.reply({ type: "result", revision: quiet.revision, request: quiet.request, advice: null })
        expect(get(songRecognition).hint).toEqual(hint)
        songRecognitionController.receiveWindow({ words: [], letters: { alphabet: [], costs: new Uint8Array() }, startMs: 0, endMs: 6000 })
        const cleared = sent(worker, "query").at(-1)
        worker.reply({ type: "result", revision: cleared.revision, request: cleared.request, advice: null, hint: null, followed: true })
        expect(get(songRecognition).hint).toBeNull()
    })
})
