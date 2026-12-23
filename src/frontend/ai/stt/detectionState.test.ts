import { describe, expect, it } from "vitest"
import { detectionState } from "./detectionState"

describe("detection status shown to the operator", () => {
    it("keeps a manual pause visible through playback and leaves it paused afterward", () => {
        expect(detectionState(true, true, false, "inactive")).toBe("paused")
        expect(detectionState(true, true, true, "inactive")).toBe("paused")
        expect(detectionState(true, true, false, "listening")).toBe("paused")
    })
    it("shows automatic video suspension after Resume without bypassing playback priority", () => {
        expect(detectionState(true, false, true, "listening")).toBe("video")
        expect(detectionState(true, false, false, "loading")).toBe("loading")
        expect(detectionState(true, false, false, "listening")).toBe("listening")
    })
    it("shows errors and loading explicitly and treats disabled Smart as off", () => {
        expect(detectionState(true, false, false, "error")).toBe("error")
        expect(detectionState(true, false, false, "loading")).toBe("loading")
        expect(detectionState(false, true, true, "error")).toBe("off")
    })
})
