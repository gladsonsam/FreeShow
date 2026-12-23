import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("../IPC/main", () => ({ sendMain: vi.fn() }))
import { MicCapture } from "./micCapture"

const input = (deviceId: string, label: string, groupId = deviceId) => ({ kind: "audioinput", deviceId, label, groupId })
const connect = (...devices: any[]) => vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => devices } })
describe("choosing the saved microphone", () => {
    afterEach(() => vi.unstubAllGlobals())
    it("finds the mixer by name when its id changed", async () => {
        connect(input("default", "Default - Webcam", "cam"), input("a", "Webcam", "cam"), input("b", "Mixer"))
        expect(await MicCapture.resolveDevice("old", "Mixer")).toEqual({ id: "b", label: "Mixer" })
        expect(await MicCapture.resolveDevice("a", "Mixer")).toEqual({ id: "b", label: "Mixer" })
    })
    it("falls back to the system default, and keeps working without a saved name", async () => {
        connect(input("default", "Default - Webcam", "cam"), input("b", "Line"), input("a", "Webcam", "cam"))
        expect(await MicCapture.resolveDevice("old", "Mixer")).toEqual({ id: "a", label: "Webcam" })
        expect(await MicCapture.resolveDevice("b")).toEqual({ id: "b", label: "Line" })
        expect(await MicCapture.resolveDeviceId("")).toBe("a")
    })
})
