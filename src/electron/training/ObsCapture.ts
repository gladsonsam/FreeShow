import WebSocket from "ws"
import { createHash, randomUUID } from "node:crypto"
export function obsAuthentication(password: string, salt: string, challenge: string) {
    const hash = (value: string) => createHash("sha256").update(value).digest("base64")
    return hash(hash(password + salt) + challenge)
}
// Read-only: no start/stop/pause/scene commands are sent to OBS.
export class ObsCapture {
    private socket: WebSocket | null = null
    private retry: NodeJS.Timeout | null = null
    private poll: NodeJS.Timeout | null = null
    private pending = new Map<string, { type: string; sentUtcMs: number }>()
    private stopped = false
    private counter = 0
    private recordingId = ""
    connected = false
    constructor(
        private url: string,
        private password: string,
        private record: (type: string, data: unknown) => void
    ) {}
    get recording() {
        return !!this.recordingId
    }
    start() {
        if (this.stopped) return
        const socket = (this.socket = new WebSocket(this.url, { handshakeTimeout: 5000, maxPayload: 1024 * 1024 }))
        socket.on("message", (buffer) => {
            if (this.socket !== socket) return
            try {
                this.message(JSON.parse(buffer.toString()))
            } catch (_) {
                this.record("obs_error", { reason: "Invalid OBS response" })
            }
        })
        socket.on("error", () => {})
        socket.on("close", (code) => {
            if (this.socket !== socket) return
            this.connected = false
            this.pending.clear()
            if (this.poll) clearInterval(this.poll)
            this.record("obs_disconnected", { code, recordingId: this.recordingId || null })
            this.recordingId = ""
            if (!this.stopped) this.retry = setTimeout(() => this.start(), 5000)
        })
    }
    private message(message: any) {
        const data = message.d || {}
        if (message.op === 0) {
            const authentication = data.authentication ? obsAuthentication(this.password, data.authentication.salt, data.authentication.challenge) : undefined
            this.socket?.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 64, ...(authentication ? { authentication } : {}) } }))
        } else if (message.op === 2) {
            this.connected = true
            this.record("obs_connected", { negotiatedRpcVersion: data.negotiatedRpcVersion })
            this.request("GetRecordStatus")
            this.request("GetRecordDirectory")
            this.poll = setInterval(() => this.request("GetRecordStatus"), 2000)
        } else if (message.op === 5 && ["RecordStateChanged", "RecordFileChanged"].includes(data.eventType)) {
            const state = data.eventData?.outputState || ""
            if (!this.recordingId && (data.eventType === "RecordFileChanged" || data.eventData?.outputActive || /STARTING|STARTED/.test(state))) this.recordingId = randomUUID()
            this.record("obs_record_event", { recordingId: this.recordingId || null, event: data.eventType, ...data.eventData })
            if (/STOPPED$/.test(state)) this.recordingId = ""
            this.request("GetRecordStatus")
        } else if (message.op === 7) {
            const request = this.pending.get(data.requestId)
            if (!request) return
            this.pending.delete(data.requestId)
            const receivedUtcMs = Date.now()
            const active = request.type === "GetRecordStatus" && data.responseData?.outputActive
            const attachedMidRecording = !!active && !this.recordingId
            if (attachedMidRecording) this.recordingId = randomUUID()
            this.record("obs_record_sample", { recordingId: this.recordingId || null, attachedMidRecording, request: request.type, sentUtcMs: request.sentUtcMs, receivedUtcMs, roundTripMs: receivedUtcMs - request.sentUtcMs, success: !!data.requestStatus?.result, code: data.requestStatus?.code, ...data.responseData })
        }
    }
    private request(type: string) {
        if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return
        // Bound memory if OBS stops answering. A reconnect provides a new timing anchor.
        if ([...this.pending.values()].some((request) => request.type === type)) {
            if ([...this.pending.values()].some((request) => Date.now() - request.sentUtcMs > 10000)) this.socket.terminate()
            return
        }
        const id = String(++this.counter)
        this.pending.set(id, { type, sentUtcMs: Date.now() })
        this.socket.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id } }))
    }
    stop() {
        this.stopped = true
        this.connected = false
        if (this.retry) clearTimeout(this.retry)
        if (this.poll) clearInterval(this.poll)
        this.pending.clear()
        const socket = this.socket
        this.socket = null
        socket?.terminate()
    }
}
