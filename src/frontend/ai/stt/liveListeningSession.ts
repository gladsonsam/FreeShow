export type ListeningState = "inactive" | "loading" | "listening" | "error"
type Result = { ok: boolean; aborted?: boolean; error?: string }
type Request = { enabled: boolean; paused: boolean; mic: string; engine: string }
type Capture = { enable: () => Promise<Result>; restartCapture: () => Promise<Result>; disable: () => void }
// Owns one live session independently of whether the floating panel is expanded.
export class LiveListeningSession {
    private generation = 0
    private request: Request | null = null
    private state: ListeningState = "inactive"
    constructor(
        private capture: Capture,
        private publish: (state: ListeningState) => void
    ) {}
    async sync(next: Request, retry = false) {
        const previous = this.request
        const changed = !previous || previous.enabled !== next.enabled || previous.paused !== next.paused || previous.mic !== next.mic || previous.engine !== next.engine
        if (!changed && (!retry || this.state === "loading" || this.state === "listening")) return
        this.request = { ...next }
        const generation = ++this.generation
        if (!next.enabled || next.paused) {
            this.capture.disable()
            this.setState("inactive")
            return
        }
        const micOnly = this.state === "listening" && previous?.engine === next.engine && previous.mic !== next.mic
        this.setState("loading")
        try {
            // enable() loads the model before microphone capture for Whisper. Initial
            // startup, model changes and recovery must all use that same ordering.
            const result = await (micOnly ? this.capture.restartCapture() : this.capture.enable())
            if (generation !== this.generation) return
            this.setState(result.aborted ? "inactive" : result.ok ? "listening" : "error")
        } catch (_) {
            if (generation === this.generation) this.setState("error")
        }
    }
    retry() {
        if (this.request) return this.sync(this.request, true)
    }
    fail() {
        this.generation++
        this.capture.disable()
        this.setState("error")
    }
    stop() {
        this.generation++
        this.request = null
        this.capture.disable()
        this.setState("inactive")
    }
    private setState(state: ListeningState) {
        this.state = state
        this.publish(state)
    }
}
