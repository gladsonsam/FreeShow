import { describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { TrainingJournal } from "./Journal"
describe("persistent training journal", () => {
    it("timestamps repeated slide/clear events and snapshots exact text without a rolling history limit", () => {
        const journal = new TrainingJournal(mkdtempSync(path.join(os.tmpdir(), "freeshow-training-")), "test")
        const snapshot = { showId: "hymn", layoutId: "service", slideId: "chorus", text: "He won't fail" }
        journal.output({ snapshot, outputId: "main", actor: "trusted-ui-event", state: { slide: 1 } })
        journal.output({ snapshot, outputId: "main", actor: "auto-lyrics", state: { slide: null } })
        for (let i = 0; i < 1501; i++) journal.write("obs_record_sample", { outputDuration: i })
        journal.close()
        const rows = readFileSync(journal.file, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        expect(rows.filter((row) => row.type === "lyric_snapshot")).toHaveLength(1)
        expect(rows.filter((row) => row.type === "output_state").map((row) => row.data.actor)).toEqual(["trusted-ui-event", "auto-lyrics"])
        expect(rows).toHaveLength(1506)
        expect(rows.every((row, i) => row.sequence === i + 1 && row.utcMs > 0 && BigInt(row.monotonicNs) > 0)).toBe(true)
        expect(rows[1].data.content.text).toBe("He won't fail")
    })
})
