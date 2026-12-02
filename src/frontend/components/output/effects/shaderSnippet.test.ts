import { describe, expect, it } from "vitest"
import { backgroundPresets, createBackgroundPreset, createPaperShader, exportShaderSnippet, getShaderControls, normalizeShaderParams, paperShaders } from "./paperShaders"
import { parseShaderSnippet } from "./shaderSnippet"

describe("Paper shader presets", () => {
    it.each(backgroundPresets)("validates the lyric background $id", (preset) => {
        const item = createBackgroundPreset(preset.id)
        expect(parseShaderSnippet(exportShaderSnippet(item))).toEqual(item)
    })
    it.each(paperShaders)("round trips every $component through a Paper snippet and JSON", (definition) => {
        const item = createPaperShader(definition.id)
        expect(parseShaderSnippet(exportShaderSnippet(item))).toEqual(item)
        expect(parseShaderSnippet(JSON.stringify(item))).toEqual(item)
        expect(normalizeShaderParams(item.shader, item.params, true)).toEqual(item.params)
        expect(new Set(getShaderControls(item.shader).map((control) => control.key)).size).toBe(Object.keys(item.params).length)
    })

    it("imports the code copied from Paper with single quotes, layout props, and trailing commas", () => {
        const item = parseShaderSnippet(`import { MeshGradient } from '@paper-design/shaders-react';
            <MeshGradient width={1920} height={1080} style={{width: '100%', height: '100%'}}
                colors={['#101026', 'rgba(80, 30, 90, 0.8)', 'hsl(210, 80%, 50%)',]}
                speed={0} distortion={.8} swirl={1e-1} />`)
        expect(item.shader).toBe("mesh_gradient")
        expect(item.params.colors).toEqual(["#101026", "rgba(80, 30, 90, 0.8)", "hsl(210, 80%, 50%)"])
        expect(item.params.speed).toBe(0)
        expect(item.params.swirl).toBe(0.1)
        expect(item.params).not.toHaveProperty("style")
    })

    it("preserves paused state in a saved JSON preset", () => {
        const item = { ...createPaperShader(), paused: true }
        expect(parseShaderSnippet(JSON.stringify(item))).toEqual(item)
    })

    it("creates independent colour arrays for each new effect", () => {
        const a = createPaperShader()
        const b = createPaperShader()
        ;(a.params.colors as string[])[0] = "#000000"
        expect(b.params.colors).not.toEqual(a.params.colors)
    })

    it.each([
        `<MeshGradient speed={alert('ran')} />`,
        `<MeshGradient {...window.settings} />`,
        `<MeshGradient colors={window.colors} />`,
        `<MeshGradient onClick={() => alert('ran')} />`,
        `<MeshGradient speed={1 + 2} />`,
        `<MeshGradient style={{ background: fetch('/private') }} />`,
        `<MeshGradient />; alert('ran')`,
        `<MeshGradient /><MeshGradient />`,
        `<MeshGradient colors={['#fff'].map(x => x)} />`,
        `<MeshGradient speed={NaN} />`,
        `<MeshGradient speed={1e999} />`,
        `<MeshGradient speed={1} speed={2} />`,
        `<MeshGradient style={{__proto__: {polluted: true}}} />`,
        `<MeshGradient style={{constructor: 'unsafe'}} />`,
        `<MeshGradient colors={['unterminated]} />`,
        `<MeshGradient speed={`,
        `<MeshGradient colors={[]} />`,
        `<MeshGradient grainOverlay={-1} />`,
        `<GrainGradient shape="unknown" />`,
        `<MeshGradient unknown={1} />`,
        `{"shader":"mesh_gradient","params":{"__proto__":{"polluted":true}}}`,
        `{"shader":"mesh_gradient","params":[]}`,
        `{"shader":"mesh_gradient","params":{"colors":["url(https://example.com)"]}}`
    ])("rejects executable, malformed, or invalid settings: %s", (snippet) => {
        expect(() => parseShaderSnippet(snippet)).toThrow()
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    })

    it("reports unsupported shaders", () => {
        expect(() => parseShaderSnippet("<LiquidMetal />")).toThrow("shader.unsupported")
    })

    it("bounds snippet size and nested literals", () => {
        expect(() => parseShaderSnippet(" ".repeat(30001))).toThrow()
        expect(() => parseShaderSnippet(`<MeshGradient style={${"[".repeat(12)}0${"]".repeat(12)}} />`)).toThrow()
    })

    it("falls back to valid defaults for damaged saved settings", () => {
        const defaults = createPaperShader().params
        const params = normalizeShaderParams("mesh_gradient", { speed: Infinity, scale: 0, distortion: 0.5, colors: [], extra: true })
        expect(params).toEqual({ ...defaults, distortion: 0.5 })
    })
})
