import { describe, expect, it, vi } from "vitest"
import { LiveListeningSession } from "./liveListeningSession"
const request = { enabled: true, paused: false, mic: "", engine: "lyrics-whisper" }
function fixture() {
    const capture = { enable: vi.fn(async () => ({ ok: true })), restartCapture: vi.fn(async () => ({ ok: true })), disable: vi.fn() }
    const publish = vi.fn()
    return { capture, publish, session: new LiveListeningSession(capture, publish) }
}
describe("continuous live listening", () => {
    it("starts on the system microphone without needing a project or an expanded panel", async () => {
        const { session, capture, publish } = fixture()
        await session.sync(request)
        expect(capture.enable).toHaveBeenCalledOnce()
        expect(publish).toHaveBeenLastCalledWith("listening")
        await session.sync(request)
        expect(capture.enable).toHaveBeenCalledOnce()
    })
    it("ignores the result of model loading if listening was paused in the meantime", async () => {
        const { session, capture, publish } = fixture()
        let complete!: (value: { ok: boolean }) => void
        capture.enable.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    complete = resolve
                })
        )
        const pending = session.sync(request)
        await session.sync({ ...request, paused: true })
        complete({ ok: true })
        await pending
        expect(publish).toHaveBeenLastCalledWith("inactive")
        expect(capture.disable).toHaveBeenCalledOnce()
        await session.sync(request)
        expect(publish).toHaveBeenLastCalledWith("listening")
    })
    it("restarts microphone capture for an input change and the full session for a model change", async () => {
        const { session, capture } = fixture()
        await session.sync(request)
        await session.sync({ ...request, mic: "mixer" })
        expect(capture.restartCapture).toHaveBeenCalledOnce()
        await session.sync({ ...request, mic: "mixer", engine: "nemotron" })
        expect(capture.enable).toHaveBeenCalledTimes(2)
    })
    it("recovers after installing a missing model but never retries while paused", async () => {
        const { session, capture, publish } = fixture()
        capture.enable.mockResolvedValueOnce({ ok: false })
        await session.sync(request)
        expect(publish).toHaveBeenLastCalledWith("error")
        await session.retry()
        expect(publish).toHaveBeenLastCalledWith("listening")
        await session.sync({ ...request, paused: true })
        await session.retry()
        expect(capture.enable).toHaveBeenCalledTimes(2)
        session.stop()
    })
})
