import { describe, expect, it } from "vitest"
import { preferProjectVersion, sameLyricWork } from "./songVersions"
const text = "we fall down we lay our crowns at the feet of Jesus we cry holy holy holy is the lamb"
const first = { id: "one", title: "We fall down", text }
const project = { id: "two", title: "We Fall Down 2", text: text + " No more fears You've dried our tears" }
describe("project arrangement resolution", () => {
    it("prefers the project's lyric-equivalent version without narrowing global recognition", () => {
        const candidates = [
            { id: "one", title: first.title, score: 0.8, excerpt: "" },
            { id: "two", title: project.title, score: 0.75, excerpt: "" }
        ]
        expect(
            preferProjectVersion(
                candidates,
                new Map([
                    ["one", first],
                    ["two", project]
                ]),
                new Set(["two"])
            )
        ).toBe(true)
        expect(candidates[0].id).toBe("two")
    })
    it("does not equate unrelated songs with the same title or replace a stronger different song", () => {
        expect(sameLyricWork(first, { ...project, text: "entirely different words about another subject far away" })).toBe(false)
        const other = { id: "other", title: "Another song", text: "different words altogether" }
        const candidates = [
            { id: "other", title: other.title, score: 0.9, excerpt: "" },
            { id: "two", title: project.title, score: 0.7, excerpt: "" }
        ]
        expect(
            preferProjectVersion(
                candidates,
                new Map([
                    ["other", other],
                    ["two", project]
                ]),
                new Set(["two"])
            )
        ).toBe(false)
    })
})
