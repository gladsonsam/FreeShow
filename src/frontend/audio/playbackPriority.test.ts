import { describe, expect, it, vi } from "vitest"
vi.mock("../stores", async () => {
    const { writable } = await import("svelte/store")
    return { outputs: writable({}), playingVideoState: writable({}) }
})
import { get } from "svelte/store"
import type { Outputs } from "../../types/Output"
import { outputs, playingVideoState } from "../stores"
import { hasPriorityVideo, videoPlaybackPriority } from "./playbackPriority"

const audience = { main: { enabled: true }, stage: { enabled: true, stageOutput: "stage" }, disabled: { enabled: false } } as unknown as Outputs
const clip = { currentTime: 10, duration: 100, paused: false, muted: false, loop: false }
describe("audience video playback priority", () => {
    it("pauses detection for clips, muted clips and audible loops", () => {
        expect(hasPriorityVideo(audience, { clip_main: clip })).toBe(true)
        expect(hasPriorityVideo(audience, { clip_main: { ...clip, muted: true } })).toBe(true)
        expect(hasPriorityVideo(audience, { clip_main: { ...clip, loop: true } })).toBe(true)
    })
    it("allows lyrics over silent looping backgrounds and ignores stage or disabled outputs", () => {
        expect(hasPriorityVideo(audience, { clip_main: { ...clip, loop: true, muted: true } })).toBe(false)
        expect(hasPriorityVideo(audience, { clip_stage: clip, clip_disabled: clip })).toBe(false)
    })
    it("resumes when playback ends or the output is disabled", () => {
        outputs.set(audience)
        playingVideoState.set({ clip_main: clip })
        expect(get(videoPlaybackPriority)).toBe(true)
        playingVideoState.set({ clip_main: { ...clip, paused: true } })
        expect(get(videoPlaybackPriority)).toBe(false)
        playingVideoState.set({ clip_main: clip })
        outputs.set({ ...audience, main: { ...audience.main, enabled: false } })
        expect(get(videoPlaybackPriority)).toBe(false)
        playingVideoState.set({})
        expect(get(videoPlaybackPriority)).toBe(false)
    })
})
