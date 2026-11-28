import { afterEach, describe, expect, it, vi } from "vitest"
import { writable } from "svelte/store"
const h = vi.hoisted(() => ({ enabled: true, send: vi.fn() }))
vi.mock("../IPC/main", () => ({ sendMain: h.send, requestMain: async () => ({ enabled: h.enabled, obsEnabled: false, obsUrl: "ws://localhost:4455", file: "session" }) }))
vi.mock("../stores", async () => {
    const { writable } = await import("svelte/store")
    return { activeProject: writable(null), outputs: writable({}), showsCache: writable({}) }
})
import { outputs, showsCache } from "../stores"
import { refreshTrainingStatus, withTrainingActor } from "./capture"
afterEach(async () => {
    h.enabled = false
    await refreshTrainingStatus()
    vi.unstubAllGlobals()
})
describe("actual output-state training labels", () => {
    it("records changed slides, clears and repeated returns while excluding duplicate notifications", async () => {
        vi.stubGlobal("window", { event: undefined })
        h.enabled = true
        outputs.set({})
        showsCache.set({ hymn: { name: "Hymn", settings: { activeLayout: "layout" }, layouts: { layout: { slides: [{ id: "verse" }] } }, slides: { verse: { items: [{ type: "text", lines: [{ text: [{ value: "Verse words" }] }] }] } } } } as any)
        await refreshTrainingStatus()
        h.send.mockClear()
        const state = { enabled: true, active: true, out: { slide: { id: "hymn", layout: "layout", index: 0 } } }
        withTrainingActor("auto-lyrics", () => outputs.set({ primary: state } as any))
        outputs.set({ primary: state } as any)
        outputs.set({ primary: { ...state, out: { slide: null } } } as any)
        outputs.set({ primary: state } as any)
        const events = h.send.mock.calls.map((args) => args[1])
        expect(events).toHaveLength(3)
        expect(events[0]).toMatchObject({ actor: "auto-lyrics", snapshot: { showId: "hymn", slideId: "verse", text: "Verse words" } })
        expect(events[1].state.slide).toBeNull()
        expect(events[2].actor).toBe("unknown")
        showsCache.update((all: any) => ({ ...all, hymn: { ...all.hymn, name: "Edited title" } }))
        expect(h.send.mock.calls.at(-1)?.[1].reason).toBe("snapshot_updated")
    })
})
