import { describe, expect, it } from "vitest"
import { pointwiseAsProducts } from "./pointwise"

const field = (id: number, content: Buffer | string) => {
    const data = Buffer.from(content as string)
    return Buffer.concat([Buffer.from([id * 8 + 2, data.length]), data])
}
const conv = (weight: string) => field(1, Buffer.concat([field(1, "x"), field(1, weight), field(2, "y"), field(4, "Conv")]))
const weight = (name: string, dims: number[]) => field(5, Buffer.concat([...dims.map((dim) => Buffer.from([8, dim])), field(8, name)]))
const model = (...parts: Buffer[]) => Buffer.concat([Buffer.from([8, 9]), field(7, Buffer.concat(parts)), field(2, "end")])

describe("rewriting convolutions as products", () => {
    it("replaces only the ones with kernel 1", () => {
        const before = model(conv("deep"), weight("deep", [4, 1, 31]))
        expect(pointwiseAsProducts(before)).toEqual(before)
        const after = pointwiseAsProducts(model(conv("flat"), weight("flat", [4, 2, 1]))).toString("latin1")
        expect(after).not.toContain("Conv")
        expect(after.match(/Transpose|MatMul/g)).toEqual(["Transpose", "Transpose", "MatMul", "Transpose"])
        expect(after.endsWith("end")).toBe(true)
    })
})
