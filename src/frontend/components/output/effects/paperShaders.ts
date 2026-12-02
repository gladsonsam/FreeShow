import type { PaperShaderItem, ShaderValue } from "../../../../types/Effects"

export interface ShaderControl {
    key: string
    label: string
    value: ShaderValue
    min?: number
    max?: number
    step?: number
    options?: string[]
    maxColors?: number
}

export interface PaperShaderDefinition {
    id: string
    component: string
    label: string
    params: Record<string, ShaderValue>
    maxColors?: number
    options?: Record<string, string[]>
    ranges?: Record<string, [number, number, number?]>
    animated?: boolean
}

const sizing = { fit: "contain", scale: 1, rotation: 0, offsetX: 0, offsetY: 0, originX: 0.5, originY: 0.5, worldWidth: 0, worldHeight: 0 }
const patternSizing = { ...sizing, fit: "none" }

// Shader definitions and supported controls. Background defaults are tailored below.
export const paperShaders: PaperShaderDefinition[] = [
    {
        id: "pulsing_border",
        component: "PulsingBorder",
        label: "shader.pulsing_border",
        maxColors: 5,
        options: { aspectRatio: ["auto", "square"] },
        ranges: { spots: [0, 4, 1] },
        params: { ...sizing, speed: 0.4, frame: 0, scale: 0.85, colorBack: "#000000", colors: ["#0dc1fd", "#d915ef", "#ff3f2e"], roundness: 0.25, thickness: 0.1, margin: 0, marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0, aspectRatio: "auto", softness: 0.75, intensity: 0.2, bloom: 0.25, spots: 4, spotSize: 0.5, pulse: 0.25, smoke: 0.3, smokeSize: 0.6 }
    },
    { id: "color_panels", component: "ColorPanels", label: "shader.color_panels", maxColors: 7, ranges: { angle1: [-1, 1], angle2: [-1, 1], length: [0, 3], density: [0, 7] }, params: { ...sizing, speed: 0.3, frame: 0, scale: 0.8, colors: ["#ff9d00", "#fd4f30", "#809bff", "#6d2eff", "#333aff", "#f15cff", "#ffd557"], colorBack: "#000000", angle1: 0, angle2: 0, length: 1.1, edges: false, blur: 0, fadeIn: 1, fadeOut: 0.3, gradient: 0, density: 3 } },
    { id: "mesh_gradient", component: "MeshGradient", label: "effect.mesh_gradient", maxColors: 10, params: { ...sizing, speed: 0.3, frame: 0, colors: ["#e0eaff", "#241d9a", "#f75092", "#9f50d3"], distortion: 0.8, swirl: 0.1, grainMixer: 0, grainOverlay: 0 } },
    { id: "grain_gradient", component: "GrainGradient", label: "shader.grain_gradient", maxColors: 7, options: { shape: ["wave", "dots", "truchet", "corners", "ripple", "blob", "sphere"] }, params: { ...sizing, speed: 0.3, frame: 0, colorBack: "#000000", colors: ["#7300ff", "#eba8ff", "#00bfff", "#2a00ff"], softness: 0.5, intensity: 0.5, noise: 0.25, shape: "corners" } },
    { id: "warp", component: "Warp", label: "shader.warp", maxColors: 10, options: { shape: ["checks", "stripes", "edge"] }, ranges: { swirlIterations: [0, 20, 1] }, params: { ...patternSizing, speed: 0.3, frame: 0, colors: ["#121212", "#9470ff", "#121212", "#8838ff"], proportion: 0.45, softness: 1, distortion: 0.25, swirl: 0.8, swirlIterations: 10, shapeScale: 0.1, shape: "checks" } },
    { id: "god_rays", component: "GodRays", label: "shader.god_rays", maxColors: 5, params: { ...sizing, offsetY: -0.55, speed: 0.3, frame: 0, colorBack: "#000000", colorBloom: "#0000ff", colors: ["#a600ff6e", "#6200fff0", "#ffffff", "#33fff5"], density: 0.3, spotty: 0.3, midIntensity: 0.4, midSize: 0.2, intensity: 0.8, bloom: 0.4 } },
    { id: "metaballs", component: "Metaballs", label: "shader.metaballs", maxColors: 8, ranges: { count: [1, 20, 1], size: [0.01, 2] }, params: { ...sizing, speed: 0.3, frame: 0, colorBack: "#000000", colors: ["#6e33cc", "#ff5500", "#ffc105", "#ffc800", "#f585ff"], count: 10, size: 0.83 } },
    { id: "swirl", component: "Swirl", label: "shader.swirl", maxColors: 10, ranges: { bandCount: [1, 20, 1] }, params: { ...sizing, speed: 0.32, frame: 0, colorBack: "#330000", colors: ["#ffd1d1", "#ff8a8a", "#660000"], bandCount: 4, twist: 0.1, center: 0.2, proportion: 0.5, softness: 0, noiseFrequency: 0.4, noise: 0.2 } },
    { id: "neuro_noise", component: "NeuroNoise", label: "shader.neuro_noise", params: { ...patternSizing, speed: 0.3, frame: 0, colorFront: "#ffffff", colorMid: "#47a6ff", colorBack: "#000000", brightness: 0.05, contrast: 0.3 } },
    { id: "perlin_noise", component: "PerlinNoise", label: "shader.perlin_noise", ranges: { octaveCount: [1, 8, 1], persistence: [0, 2], lacunarity: [0.01, 4] }, params: { ...patternSizing, speed: 0.3, frame: 0, colorBack: "#632ad5", colorFront: "#fccff7", proportion: 0.35, softness: 0.1, octaveCount: 1, persistence: 1, lacunarity: 1.5 } },
    { id: "dot_orbit", component: "DotOrbit", label: "shader.dot_orbit", maxColors: 10, ranges: { stepsPerColor: [1, 10, 1], spreading: [0, 2] }, params: { ...patternSizing, speed: 0.3, frame: 0, colorBack: "#000000", colors: ["#ffc96b", "#ff6200", "#ff2f00", "#421100", "#1a0000"], size: 1, sizeRange: 0, spreading: 1, stepsPerColor: 4 } },
    { id: "smoke_ring", component: "SmokeRing", label: "shader.smoke_ring", maxColors: 10, ranges: { noiseScale: [0.01, 10], noiseIterations: [1, 8, 1], radius: [0.01, 1] }, params: { ...sizing, scale: 0.8, speed: 0.3, frame: 0, colorBack: "#000000", colors: ["#ffffff"], noiseScale: 3, noiseIterations: 8, radius: 0.25, thickness: 0.65, innerShape: 0.7 } },
    { id: "spiral", component: "Spiral", label: "shader.spiral", ranges: { density: [0.01, 10] }, params: { ...patternSizing, speed: 0.3, frame: 0, colorBack: "#001429", colorFront: "#79d1ff", density: 1, distortion: 0, strokeWidth: 0.5, strokeTaper: 0, strokeCap: 0, noise: 0, noiseFrequency: 0.3, softness: 0 } },
    { id: "waves", component: "Waves", label: "shader.waves", animated: false, ranges: { spacing: [0.01, 5] }, params: { ...patternSizing, scale: 0.6, colorFront: "#ffbb00", colorBack: "#000000", shape: 0, frequency: 0.5, amplitude: 0.5, spacing: 1.2, proportion: 0.1, softness: 0 } }
]

export function getPaperShader(id: string) {
    return paperShaders.find((shader) => shader.id === id || shader.component === id)
}

export function createPaperShader(id = "mesh_gradient"): PaperShaderItem {
    const definition = getPaperShader(id)
    if (!definition) throw new Error("shader.unsupported")
    return { type: "paper_shader", shader: definition.id, params: JSON.parse(JSON.stringify(definition.params)) }
}

// One distinct starting point per shader. Presets remain normal editable settings.
export const backgroundPresets = [
    { id: "pulsing_border", name: "shader.pulsing_border", shader: "pulsing_border", params: { colors: ["#40ccff", "#e144df", "#a6a5ff"], colorBack: "#000000", speed: 0.35, thickness: 0.07, smoke: 0.08, scale: 0.85 } },
    { id: "soft_shapes", name: "shader.soft_shapes", shader: "metaballs", params: { colors: ["#ffcc00", "#ff6a00", "#ec53ca", "#7536c4"], colorBack: "#000000", speed: 0.2, count: 10, size: 0.83 } },
    { id: "color_panels", name: "shader.color_panels", shader: "color_panels", params: { colors: ["#ff9d00", "#fd4f30", "#809bff", "#6d2eff", "#333aff", "#f15cff", "#ffd557"], colorBack: "#000000", speed: 0.25, density: 3, scale: 0.8 } },
    { id: "evening", name: "shader.evening", shader: "mesh_gradient", params: { colors: ["#123e66", "#29a0ad", "#99d5bf", "#f2cd8c"], speed: 0.18, distortion: 0.8, swirl: 0.2, grainOverlay: 0.02 } },
    { id: "dusk", name: "shader.dusk", shader: "grain_gradient", params: { colors: ["#f5b342", "#ee633b", "#b52332", "#542431"], colorBack: "#381d20", speed: 0.15, noise: 0.18, softness: 0.65, intensity: 0.35, shape: "corners" } },
    { id: "marble", name: "shader.marble", shader: "warp", params: { colors: ["#063a2c", "#168665", "#70c49b", "#f1e9cf"], speed: 0.12, shape: "checks", shapeScale: 0.15, softness: 0.8, distortion: 0.4, swirl: 0.7, swirlIterations: 8 } },
    { id: "soft_light", name: "shader.soft_light", shader: "god_rays", params: { colors: ["#ffb52e", "#ffe6a3", "#ec762b"], colorBack: "#000000", colorBloom: "#f3ae43", speed: 0.12, intensity: 0.65, bloom: 0.25, midIntensity: 0.15, density: 0.25, spotty: 0.2 } },
    { id: "ribbons", name: "shader.ribbons", shader: "swirl", params: { colors: ["#fff0dc", "#fa765b", "#bc2945"], colorBack: "#461a25", speed: 0.12, bandCount: 4, softness: 0.2, twist: 0.15, noise: 0.1 } },
    { id: "flowing_light", name: "shader.flowing_light", shader: "neuro_noise", params: { colorFront: "#a7fff2", colorMid: "#00bca9", colorBack: "#00201f", brightness: 0.04, contrast: 0.3, speed: 0.16 } },
    { id: "mist", name: "shader.mist", shader: "perlin_noise", params: { colorBack: "#252525", colorFront: "#ddddda", speed: 0.08, scale: 1.3, proportion: 0.4, softness: 0.45, octaveCount: 3, persistence: 0.5, lacunarity: 1.8 } },
    { id: "floating_lights", name: "shader.floating_lights", shader: "dot_orbit", params: { colors: ["#ffcc33", "#ff523d", "#25cebb", "#ece9dd"], colorBack: "#000000", speed: 0.18, size: 0.55, sizeRange: 0.3, spreading: 1.2 } },
    { id: "light_ring", name: "shader.light_ring", shader: "smoke_ring", params: { colors: ["#ffca63", "#ff5b22"], colorBack: "#000000", radius: 0.4, thickness: 0.6, speed: 0.1, noiseScale: 3 } },
    { id: "spiral", name: "shader.spiral", shader: "spiral", params: { colorFront: "#f4efe4", colorBack: "#101010", softness: 0.3, density: 0.8, speed: 0.1, distortion: 0.15 } },
    { id: "waves", name: "shader.waves", shader: "waves", params: { colorFront: "#f4e9c7", colorBack: "#bd8626", softness: 0.2, amplitude: 0.35, frequency: 0.35, shape: 0.7, rotation: -15 } }
]

export function createBackgroundPreset(id: string): PaperShaderItem {
    const preset = backgroundPresets.find((preset) => preset.id === id)
    if (!preset) throw new Error("shader.unsupported")
    const item = createPaperShader(preset.shader)
    item.params = normalizeShaderParams(preset.shader, preset.params, true)
    return item
}

export function getShaderControls(id: string): ShaderControl[] {
    const definition = getPaperShader(id)
    if (!definition) return []
    return Object.entries(definition.params).map(([key, value]) => {
        const ranges: Record<string, [number, number, number?]> = { speed: [-5, 5], frame: [0, 3600000, 100], scale: [0.01, 10], rotation: [-360, 360, 1], offsetX: [-2, 2], offsetY: [-2, 2], worldWidth: [0, 4096, 1], worldHeight: [0, 4096, 1] }
        const [min, max, step = 0.01] = definition.ranges?.[key] || ranges[key] || [0, 1]
        return { key, label: `shader.${key}`, value, min, max, step, maxColors: definition.maxColors, options: key === "fit" ? ["none", "contain", "cover"] : definition.options?.[key] }
    })
}

function validColor(value: unknown): value is string {
    return typeof value === "string" && value.length <= 100 && (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) || /^(?:rgb|hsl)a?\([\d\s.,%+\-/deg]+\)$/i.test(value) || /^(?:transparent|black|white|red|green|blue)$/i.test(value))
}

/** Validate saved/imported presets against the controls we actually support. */
export function normalizeShaderParams(id: string, values: Record<string, unknown>, strict = false): Record<string, ShaderValue> {
    const definition = getPaperShader(id)
    if (!definition) throw new Error("shader.unsupported")
    const params = createPaperShader(id).params
    const controls = getShaderControls(id)
    for (const [key, value] of Object.entries(values)) {
        const control = controls.find((c) => c.key === key)
        if (!control) {
            if (strict) throw new Error("shader.invalid_settings")
            continue
        }
        let valid = false
        if (Array.isArray(control.value)) valid = Array.isArray(value) && value.length > 0 && value.length <= (definition.maxColors || 10) && value.every(validColor)
        else if (control.options) valid = typeof value === "string" && control.options.includes(value)
        else if (typeof control.value === "number") valid = typeof value === "number" && Number.isFinite(value) && value >= control.min! && value <= control.max! && (control.step !== 1 || Number.isInteger(value))
        else if (key.startsWith("color")) valid = validColor(value)
        else valid = typeof value === typeof control.value
        if (valid) params[key] = value as ShaderValue
        else if (strict) throw new Error("shader.invalid_settings")
    }
    return params
}

export function exportShaderSnippet(item: PaperShaderItem) {
    const definition = getPaperShader(item.shader)
    if (!definition) return ""
    const params = normalizeShaderParams(item.shader, item.params)
    const props = Object.entries(params)
        .map(([key, value]) => `  ${key}={${JSON.stringify(value)}}`)
        .join("\n")
    return `<${definition.component}\n${props}\n/>`
}
