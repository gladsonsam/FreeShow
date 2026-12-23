import fs from "node:fs"
import path from "node:path"
import { createHash, randomUUID } from "node:crypto"
export class TrainingJournal {
    readonly sessionId = randomUUID()
    readonly file: string
    private sequence = 0
    private snapshots = new Set<string>()
    constructor(directory: string, version: string, build: unknown = null) {
        fs.mkdirSync(directory, { recursive: true })
        this.file = path.join(directory, `${new Date().toISOString().replace(/[:.]/g, "-")}-${this.sessionId}.jsonl`)
        fs.writeFileSync(this.file, "", { flag: "wx" })
        this.write("session_start", { appVersion: version, build, schemaVersion: 1, timing: "logical output state, not rendered-frame acknowledgement", annotationStatus: "operator timing may differ from sung-word onset" })
    }
    write(type: string, data: unknown) {
        const record = { schemaVersion: 1, sessionId: this.sessionId, sequence: ++this.sequence, type, utcMs: Date.now(), utc: new Date().toISOString(), monotonicNs: process.hrtime.bigint().toString(), data }
        fs.appendFileSync(this.file, JSON.stringify(record) + "\n", { encoding: "utf8", flush: true })
    }
    output(event: { snapshot: unknown; [key: string]: unknown }) {
        const snapshotId = createHash("sha256").update(JSON.stringify(event.snapshot)).digest("hex")
        if (!this.snapshots.has(snapshotId)) {
            this.write("lyric_snapshot", { snapshotId, content: event.snapshot })
            this.snapshots.add(snapshotId)
        }
        const { snapshot: _snapshot, ...rest } = event
        this.write("output_state", { ...rest, snapshotId })
    }
    close() {
        this.write("session_end", {})
    }
}
