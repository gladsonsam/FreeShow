import { describe, expect, it, vi } from "vitest"
import WebSocket, { WebSocketServer } from "ws"
import { ObsCapture, obsAuthentication } from "./ObsCapture"
describe("read-only OBS timing capture", () => {
    it("authenticates, captures recording status, pauses and paths, and never controls OBS", async () => {
        const server = new WebSocketServer({ port: 0 })
        await new Promise<void>((resolve) => server.on("listening", resolve))
        const requests: string[] = [],
            records: { type: string; data: any }[] = []
        let authenticated = false
        server.on("connection", (socket) => {
            socket.send(JSON.stringify({ op: 0, d: { authentication: { salt: "salt", challenge: "challenge" } } }))
            socket.on("message", (raw) => {
                const msg = JSON.parse(raw.toString())
                if (msg.op === 1) {
                    authenticated = msg.d.authentication === obsAuthentication("private", "salt", "challenge")
                    socket.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }))
                    socket.send(JSON.stringify({ op: 5, d: { eventType: "RecordStateChanged", eventData: { outputState: "OBS_WEBSOCKET_OUTPUT_PAUSED", outputActive: true, outputPath: null } } }))
                    socket.send(JSON.stringify({ op: 5, d: { eventType: "RecordFileChanged", eventData: { newOutputPath: "service.mkv" } } }))
                } else if (msg.op === 6) {
                    requests.push(msg.d.requestType)
                    socket.send(JSON.stringify({ op: 7, d: { requestId: msg.d.requestId, requestStatus: { result: true, code: 100 }, responseData: msg.d.requestType === "GetRecordStatus" ? { outputActive: true, outputPaused: true, outputDuration: 1234 } : { recordDirectory: "D:/Recordings" } } }))
                }
            })
        })
        const address = server.address() as { port: number }
        const capture = new ObsCapture(`ws://127.0.0.1:${address.port}`, "private", (type, data) => records.push({ type, data }))
        try {
            capture.start()
            await new Promise<void>((resolve, reject) => {
                const timer = setInterval(() => {
                    if (records.some((r) => r.data.outputDuration === 1234) && records.some((r) => r.data.recordDirectory)) {
                        clearInterval(timer)
                        clearTimeout(timeout)
                        resolve()
                    }
                }, 10)
                const timeout = setTimeout(() => {
                    clearInterval(timer)
                    reject(new Error("No OBS samples"))
                }, 3000)
            })
            expect(authenticated).toBe(true)
            expect(requests.every((request) => ["GetRecordStatus", "GetRecordDirectory"].includes(request))).toBe(true)
            expect(records.some((r) => r.data.newOutputPath === "service.mkv")).toBe(true)
            expect(JSON.stringify(records)).not.toContain("private")
            expect(records.find((r) => r.data.outputDuration)?.data.roundTripMs).toBeGreaterThanOrEqual(0)
        } finally {
            capture.stop()
            for (const client of server.clients) client.terminate()
            await new Promise<void>((resolve) => server.close(() => resolve()))
        }
    })
    // The order OBS really answers in, seen on the church PC
    it("knows a recording is over although OBS briefly still says it is active", () => {
        vi.useFakeTimers()
        const capture = new ObsCapture("ws://unused", "", () => {}) as any
        const event = (outputState: string, outputActive: boolean) => capture.message({ op: 5, d: { eventType: "RecordStateChanged", eventData: { outputState, outputActive } } })
        const sample = (outputActive: boolean) => {
            vi.advanceTimersByTime(2000)
            capture.pending.set("1", { type: "GetRecordStatus", sentUtcMs: Date.now() })
            capture.message({ op: 7, d: { requestId: "1", requestStatus: { result: true }, responseData: { outputActive } } })
            return capture.recording
        }
        vi.advanceTimersByTime(10000)
        event("OBS_WEBSOCKET_OUTPUT_STARTING", false)
        expect(sample(false)).toBe(true)
        event("OBS_WEBSOCKET_OUTPUT_STARTED", true)
        expect(sample(true)).toBe(true)
        event("OBS_WEBSOCKET_OUTPUT_STOPPED", false)
        expect(sample(true)).toBe(false)
        expect(sample(false)).toBe(false)
        // attached mid-recording, then the stopped event got lost
        vi.advanceTimersByTime(10000)
        expect(sample(true)).toBe(true)
        expect([sample(false), sample(false), sample(false)]).toEqual([true, true, false])
        vi.useRealTimers()
    })
})
