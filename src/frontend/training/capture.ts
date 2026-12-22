import { get, writable, type Unsubscriber } from "svelte/store"
import type { TrainingStatus } from "../../types/Training"
import { Main } from "../../types/IPC/Main"
import { requestMain, sendMain } from "../IPC/main"
import { activeProject, outputs, showsCache } from "../stores"
import { lyricSlides } from "../audio/lyrics/lyricSlides"
export const trainingStatus = writable<TrainingStatus>({ enabled: false, obsEnabled: false, obsUrl: "ws://127.0.0.1:4455", recordAudio: false, file: "", obsConnected: false, passwordSet: false, error: "" })
let unsubscribe: Unsubscriber | null = null
let actor = "unknown"
let currentFile = ""
export function withTrainingActor<T>(source: string, action: () => T): T {
    const previous = actor
    actor = source
    try {
        return action()
    } finally {
        actor = previous
    }
}
export async function refreshTrainingStatus() {
    const status = await requestMain(Main.TRAINING_STATUS)
    if (!status) return
    trainingStatus.set(status)
    if (currentFile !== status.file) {
        unsubscribe?.()
        unsubscribe = null
        currentFile = status.file
    }
    if (!status.enabled) {
        unsubscribe?.()
        unsubscribe = null
        return
    }
    if (unsubscribe) return
    const previous = new Map<string, { state: string; snapshot: string }>()
    const rendererSession = crypto.randomUUID()
    const capture = (all: import("../../types/Output").Outputs) => {
        const observedUtcMs = Date.now(),
            observedMonotonicMs = performance.now()
        for (const id of new Set([...previous.keys(), ...Object.keys(all)])) {
            const output = all[id]
            // Ignore playback progress and other frame-rate state; retain output layers,
            // slide position, enable/active changes, and clear/blackout transitions.
            const state = output ? { enabled: output.enabled, active: output.active, style: output.style, visibility: output.show, slide: output.out?.slide || null, background: output.out?.background ? { path: output.out.background.path, type: output.out.background.type } : null, effects: output.out?.effects || [], overlays: output.out?.overlays || [], scene: output.out?.scene || null } : null
            const slide = output?.out?.slide
            const show = slide?.id ? get(showsCache)[slide.id] : null
            const layoutId = slide?.layout || show?.settings?.activeLayout
            const nativeSlides = show ? lyricSlides(show, layoutId) : []
            const resolved = nativeSlides.find((entry) => entry.index === slide?.index)
            const snapshot = { projectId: get(activeProject), showId: slide?.id || null, layoutId: layoutId || null, slideIndex: slide?.index ?? null, slideId: resolved?.id || null, title: show?.name || null, text: resolved?.text ?? null, layoutSlides: nativeSlides, textKind: "native text; dynamic substitutions and rendered timing not verified" }
            const stateKey = JSON.stringify(state),
                snapshotKey = JSON.stringify(snapshot)
            const old = previous.get(id)
            if (old?.state === stateKey && old.snapshot === snapshotKey) continue
            const reason = !output ? "removed" : !old ? "initial" : old.state === stateKey ? "snapshot_updated" : "changed"
            previous.set(id, { state: stateKey, snapshot: snapshotKey })
            if (!output) previous.delete(id)
            const event = window.event
            const origin = actor !== "unknown" ? actor : event?.isTrusted && /^(click|pointer|mouse|key)/.test(event.type) ? "trusted-ui-event" : "unknown"
            sendMain(Main.TRAINING_OUTPUT, { observedUtcMs, observedMonotonicMs, rendererSession, outputId: id, reason, actor: origin, state, snapshot })
        }
    }
    const observe = (all: import("../../types/Output").Outputs) => {
        try {
            capture(all)
        } catch (_) {
            trainingStatus.update((status) => ({ ...status, error: "An output change could not be logged." }))
        }
    }
    const stopOutputs = outputs.subscribe(observe)
    const stopShows = showsCache.subscribe(() => observe(get(outputs)))
    unsubscribe = () => {
        stopOutputs()
        stopShows()
    }
}
