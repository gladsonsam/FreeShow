// Backpressure for the slower singing model. Keep recent microphone audio instead
// of accumulating an ever older service in the utility process's IPC queue.
export class LiveAudioQueue {
    private pending = Buffer.alloc(0)
    private skippedSamples = 0
    private busy = false
    constructor(
        private send: (audio: Uint8Array, skippedSamples: number) => void,
        private maxBytes = 12 * 16000 * 2
    ) {}
    push(audio: Uint8Array) {
        this.pending = Buffer.concat([this.pending, audio])
        if (this.pending.length > this.maxBytes) {
            const dropped = this.pending.length - this.maxBytes
            this.pending = this.pending.subarray(dropped)
            this.skippedSamples += dropped / 2
        }
        this.flush()
    }
    /** Sound that is not worth sending. The clock still has to count it. */
    skip(samples: number) {
        this.skippedSamples += this.pending.length / 2 + samples
        this.pending = Buffer.alloc(0)
    }
    acknowledge() {
        this.busy = false
        this.flush()
    }
    clear() {
        this.pending = Buffer.alloc(0)
        this.skippedSamples = 0
        this.busy = false
    }
    private flush() {
        if (this.busy || !this.pending.length) return
        const audio = this.pending.subarray(0, 3200)
        this.pending = this.pending.subarray(audio.length)
        const skipped = this.skippedSamples
        this.skippedSamples = 0
        this.busy = true
        this.send(audio, skipped)
    }
}
