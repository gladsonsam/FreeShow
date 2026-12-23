import fs from "node:fs"
import path from "node:path"

const SAMPLE_RATE = 16000
const FLUSH_BYTES = SAMPLE_RATE * 2 // one second
const MIN_FREE_BYTES = 5 * 1024 ** 3

// Saves exactly what the recognizer hears (16 kHz mono, about 115 MB an hour) beside the
// journal, so a missed or wrong suggestion can be replayed with the same sound.
export class AudioLog {
    private fd: number | null = null
    private file = ""
    private pending: Buffer[] = []
    private pendingBytes = 0
    private written = 0
    private count = 0
    constructor(
        private journalFile: string,
        private record: (type: string, data: unknown) => void
    ) {}
    push(audio: Uint8Array) {
        if (this.fd === null) this.open()
        this.pending.push(Buffer.from(audio))
        this.pendingBytes += audio.byteLength
        if (this.pendingBytes >= FLUSH_BYTES) this.flush()
    }
    close() {
        if (this.fd === null) return
        this.flush()
        fs.writeSync(this.fd, wavHeader(this.written), 0, 44, 0)
        fs.closeSync(this.fd)
        this.fd = null
        this.record("audio_file_end", { file: path.basename(this.file), samples: this.written / 2 })
    }
    private open() {
        const directory = path.dirname(this.journalFile)
        const { bavail, bsize } = fs.statfsSync(directory)
        if (bavail * bsize < MIN_FREE_BYTES) throw new Error("Not enough free space to record audio")
        this.file = this.journalFile.replace(/\.jsonl$/, `-${++this.count}.wav`)
        this.fd = fs.openSync(this.file, "wx")
        this.written = 0
        // The PC may simply be switched off. This size means "until the end of the file" to FFmpeg.
        fs.writeSync(this.fd, wavHeader(0xffffffff - 36))
        this.record("audio_file_start", { file: path.basename(this.file), sampleRate: SAMPLE_RATE })
    }
    private flush() {
        if (this.fd === null || !this.pendingBytes) return
        fs.writeSync(this.fd, Buffer.concat(this.pending))
        this.written += this.pendingBytes
        this.pending = []
        this.pendingBytes = 0
    }
}

function wavHeader(dataBytes: number) {
    const header = Buffer.alloc(44)
    header.write("RIFF", 0)
    header.writeUInt32LE(dataBytes + 36, 4)
    header.write("WAVEfmt ", 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20) // PCM
    header.writeUInt16LE(1, 22) // mono
    header.writeUInt32LE(SAMPLE_RATE, 24)
    header.writeUInt32LE(SAMPLE_RATE * 2, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write("data", 36)
    header.writeUInt32LE(dataBytes, 40)
    return header
}
