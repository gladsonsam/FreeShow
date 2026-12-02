import type { PaperShaderItem } from "../../../../types/Effects"
import { createPaperShader, getPaperShader, normalizeShaderParams } from "./paperShaders"

/** Small literal-only reader. No eval, functions, identifiers, or property access. */
class LiteralReader {
    index = 0
    constructor(private source: string) {}
    whitespace() {
        while (/\s/.test(this.source[this.index] || "") && this.index < this.source.length) this.index++
    }
    read(depth = 0): unknown {
        if (depth > 8) throw new Error("shader.invalid_snippet")
        this.whitespace()
        const char = this.source[this.index]
        if (char === '"' || char === "'") return this.string()
        if (char === "[" || char === "{") {
            const object = char === "{"
            const end = object ? "}" : "]"
            const result: any = object ? Object.create(null) : []
            this.index++
            this.whitespace()
            while (this.source[this.index] !== end) {
                let key = ""
                if (object) {
                    if (/['"]/.test(this.source[this.index] || "")) key = this.string()
                    else {
                        const match = this.source.slice(this.index).match(/^[a-zA-Z_]\w*/)
                        if (!match) throw new Error("shader.invalid_snippet")
                        key = match[0]
                        this.index += key.length
                    }
                    if (["__proto__", "prototype", "constructor"].includes(key) || Object.prototype.hasOwnProperty.call(result, key)) throw new Error("shader.invalid_snippet")
                    this.whitespace()
                    if (this.source[this.index++] !== ":") throw new Error("shader.invalid_snippet")
                }
                const value = this.read(depth + 1)
                if (object) result[key] = value
                else result.push(value)
                this.whitespace()
                if (this.source[this.index] === end) break
                if (this.source[this.index++] !== ",") throw new Error("shader.invalid_snippet")
                this.whitespace()
            }
            this.index++
            return result
        }
        const match = this.source.slice(this.index).match(/^(?:true|false|null|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i)
        if (!match) throw new Error("shader.invalid_snippet")
        this.index += match[0].length
        if (match[0] === "true") return true
        if (match[0] === "false") return false
        if (match[0] === "null") return null
        const number = Number(match[0])
        if (!Number.isFinite(number)) throw new Error("shader.invalid_snippet")
        return number
    }
    string() {
        const quote = this.source[this.index++]
        let result = ""
        while (this.index < this.source.length) {
            const char = this.source[this.index++]
            if (char === quote) return result
            if (char === "\\") {
                const escaped = this.source[this.index++]
                const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", '"': '"', "'": "'", "/": "/" }
                if (escaped === "u") {
                    const hex = this.source.slice(this.index, this.index + 4)
                    if (!/^[a-f\d]{4}$/i.test(hex)) throw new Error("shader.invalid_snippet")
                    result += String.fromCharCode(parseInt(hex, 16))
                    this.index += 4
                } else if (escapes[escaped] !== undefined) result += escapes[escaped]
                else throw new Error("shader.invalid_snippet")
            } else result += char
        }
        throw new Error("shader.invalid_snippet")
    }
}

export function parseShaderSnippet(source: string): PaperShaderItem {
    if (source.length > 30000) throw new Error("shader.invalid_snippet")
    const input = source.trim()
    if (input.startsWith("{")) {
        let data: any
        try {
            data = JSON.parse(input)
        } catch {
            throw new Error("shader.invalid_snippet")
        }
        if (!data || typeof data.shader !== "string" || !data.params || Array.isArray(data.params) || typeof data.params !== "object") throw new Error("shader.invalid_snippet")
        const item = createPaperShader(data.shader)
        item.params = normalizeShaderParams(item.shader, data.params, true)
        if (typeof data.paused === "boolean") item.paused = data.paused
        return item
    }

    // Allow the import line copied from Paper, then exactly one component.
    const jsx = input.replace(/^import\s*\{\s*\w+\s*\}\s*from\s*['"]@paper-design\/shaders-react['"];?\s*/, "")
    const tag = jsx.match(/^<([A-Z]\w*)\b/)
    if (!tag) throw new Error("shader.invalid_snippet")
    const definition = getPaperShader(tag[1])
    if (!definition) throw new Error("shader.unsupported")
    const reader = new LiteralReader(jsx)
    reader.index = tag[0].length
    const values: Record<string, unknown> = Object.create(null)
    while (true) {
        reader.whitespace()
        if (jsx.slice(reader.index).match(/^\/>\s*;?\s*$/)) break
        const attribute = jsx.slice(reader.index).match(/^([a-zA-Z]\w*)\s*=\s*/)
        if (!attribute) throw new Error("shader.invalid_snippet")
        const key = attribute[1]
        if (["__proto__", "constructor", "prototype"].includes(key) || Object.prototype.hasOwnProperty.call(values, key)) throw new Error("shader.invalid_snippet")
        reader.index += attribute[0].length
        let value: unknown
        if (jsx[reader.index] === "{") {
            reader.index++
            value = reader.read()
            reader.whitespace()
            if (jsx[reader.index++] !== "}") throw new Error("shader.invalid_snippet")
        } else if (/['"]/.test(jsx[reader.index] || "")) value = reader.string()
        else throw new Error("shader.invalid_snippet")
        // Layout belongs to FreeShow; it doesn't affect the shader settings.
        if (!["width", "height", "style", "className"].includes(key)) values[key] = value
    }
    const item = createPaperShader(definition.id)
    item.params = normalizeShaderParams(item.shader, values, true)
    return item
}
