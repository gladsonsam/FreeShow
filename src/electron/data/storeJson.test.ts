import { describe, expect, it } from "vitest"
import { deserializeStoreJson } from "./storeJson"
describe("store JSON encoding", () => {
    it("preserves paths, Unicode and settings with or without a Windows UTF-8 BOM", () => {
        const value = { dataPath: "C:\\Users\\user\\Documents\\FreeShow", title: "Hymn 🎵", trainingCapture: { enabled: true } }
        for (const prefix of ["", "\uFEFF"]) expect(deserializeStoreJson(prefix + JSON.stringify(value))).toEqual(value)
    })
    it("still rejects malformed JSON instead of silently resetting settings", () => {
        expect(() => deserializeStoreJson("\uFEFF{broken}")).toThrow(SyntaxError)
    })
})
