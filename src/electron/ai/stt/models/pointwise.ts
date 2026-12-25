// Rewrites the convolutions with kernel 1 in an ONNX file as the matrix products they are. The result
// is the same, but OpenVINO has no fast version of the first on Intel graphics: they took more than
// half of the time. An ONNX file is a protobuf message; only the few nodes concerned are replaced.
interface Field {
    id: number
    from: number // of the whole field
    start: number // of its content
    end: number
    value: number
}

function readFields(data: Buffer, start = 0, end = data.length): Field[] {
    const fields: Field[] = []
    let at = start
    const varint = () => {
        let value = 0
        for (let scale = 1; ; scale *= 128) {
            const byte = data[at++]
            value += (byte & 127) * scale
            if (byte < 128) return value
        }
    }
    while (at < end) {
        const from = at
        const key = varint()
        const wire = key & 7
        let value = 0
        if (wire === 0) value = varint()
        const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : 0
        fields.push({ id: Math.floor(key / 8), from, start: at, end: at + length, value })
        at += length
    }
    return fields
}

function varint(value: number) {
    const bytes: number[] = []
    for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) + 128)
    return Buffer.from([...bytes, value])
}
const header = (id: number, length: number) => Buffer.concat([varint(id * 8 + 2), varint(length)])
const message = (id: number, content: Buffer | string) => {
    const data = Buffer.from(content as string)
    return Buffer.concat([header(id, data.length), data])
}
function node(type: string, inputs: string[], output: string, permutation?: number[]) {
    const parts = [...inputs.map((input) => message(1, input)), message(2, output), message(3, output), message(4, type)]
    // name, ints and the type "ints" of the attribute
    if (permutation) parts.push(message(5, Buffer.concat([message(1, "perm"), ...permutation.map((axis) => Buffer.from([8 * 8, axis])), Buffer.from([160, 1, 7])])))
    return message(1, Buffer.concat(parts))
}

export function pointwiseAsProducts(model: Buffer): Buffer {
    const fields = readFields(model)
    const graph = fields.find(({ id }) => id === 7)
    if (!graph) throw new Error("The model has no graph")
    const parts = readFields(model, graph.start, graph.end)
    const text = ({ start, end }: Field) => model.toString("utf8", start, end)

    const pointwise = new Set<string>()
    for (const { start, end } of parts.filter(({ id }) => id === 5)) {
        const tensor = readFields(model, start, end)
        const name = tensor.find(({ id }) => id === 8)
        const dims = tensor.filter(({ id }) => id === 1).flatMap((dim) => (dim.end > dim.start ? readPacked(model, dim) : [dim.value]))
        if (name && dims.length === 3 && dims[2] === 1 && dims[1] > 1) pointwise.add(text(name))
    }

    const chunks: Buffer[] = []
    for (const part of parts) {
        const inner = part.id === 1 ? readFields(model, part.start, part.end) : []
        const inputs = inner.filter(({ id }) => id === 1).map(text)
        const type = inner.find(({ id }) => id === 4)
        if (!type || text(type) !== "Conv" || inputs.length !== 2 || !pointwise.has(inputs[1])) {
            chunks.push(model.subarray(part.from, part.end))
            continue
        }
        const output = text(inner.find(({ id }) => id === 2)!)
        chunks.push(node("Transpose", [inputs[0]], `${output}/in`, [0, 2, 1]), node("Transpose", [inputs[1]], `${output}/weight`, [2, 1, 0]), node("MatMul", [`${output}/in`, `${output}/weight`], `${output}/out`), node("Transpose", [`${output}/out`], output, [0, 2, 1]))
    }
    const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    return Buffer.concat([model.subarray(0, graph.from), header(7, length), ...chunks, model.subarray(graph.end)])
}

function readPacked(data: Buffer, { start, end }: Field) {
    const values: number[] = []
    let value = 0
    let scale = 1
    for (let at = start; at < end; at++) {
        value += (data[at] & 127) * scale
        scale *= 128
        if (data[at] > 127) continue
        values.push(value)
        value = 0
        scale = 1
    }
    return values
}
