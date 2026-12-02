import {
    ShaderMount,
    pulsingBorderFragmentShader,
    colorPanelsFragmentShader,
    PulsingBorderAspectRatios,
    ShaderFitOptions,
    GrainGradientShapes,
    WarpPatterns,
    getShaderColorFromString,
    getShaderNoiseTexture,
    meshGradientFragmentShader,
    grainGradientFragmentShader,
    warpFragmentShader,
    godRaysFragmentShader,
    metaballsFragmentShader,
    swirlFragmentShader,
    neuroNoiseFragmentShader,
    perlinNoiseFragmentShader,
    dotOrbitFragmentShader,
    smokeRingFragmentShader,
    spiralFragmentShader,
    wavesFragmentShader
} from "@paper-design/shaders"
import type { ShaderMountUniforms } from "@paper-design/shaders"
import type { PaperShaderItem } from "../../../../types/Effects"
import { normalizeShaderParams } from "./paperShaders"

const fragments: Record<string, string> = {
    pulsing_border: pulsingBorderFragmentShader,
    color_panels: colorPanelsFragmentShader,
    mesh_gradient: meshGradientFragmentShader,
    grain_gradient: grainGradientFragmentShader,
    warp: warpFragmentShader,
    god_rays: godRaysFragmentShader,
    metaballs: metaballsFragmentShader,
    swirl: swirlFragmentShader,
    neuro_noise: neuroNoiseFragmentShader,
    perlin_noise: perlinNoiseFragmentShader,
    dot_orbit: dotOrbitFragmentShader,
    smoke_ring: smokeRingFragmentShader,
    spiral: spiralFragmentShader,
    waves: wavesFragmentShader
}

// Paper's noise image is embedded in the package, so shaders work offline.
let noise: Promise<HTMLImageElement> | undefined
function loadNoise() {
    return (noise ??= new Promise((resolve, reject) => {
        const image = getShaderNoiseTexture()
        if (!image) {
            reject(new Error("shader.render_error"))
            return
        }
        if (image.complete && image.naturalWidth) resolve(image)
        else {
            image.onload = () => resolve(image)
            image.onerror = () => reject(new Error("shader.render_error"))
        }
    }))
}

export async function getShaderUniforms(item: PaperShaderItem): Promise<ShaderMountUniforms> {
    const params = normalizeShaderParams(item.shader, item.params)
    const uniforms: ShaderMountUniforms = {}
    for (const [key, value] of Object.entries(params)) {
        if (key === "speed" || key === "frame") continue
        if (key === "colors" && Array.isArray(value)) {
            uniforms.u_colors = value.map((color) => getShaderColorFromString(color))
            uniforms.u_colorsCount = value.length
        } else if (key.startsWith("color") && typeof value === "string") uniforms[`u_${key}`] = getShaderColorFromString(value)
        else if (key === "fit") uniforms.u_fit = ShaderFitOptions[value as keyof typeof ShaderFitOptions]
        else if (key === "shape" && item.shader === "grain_gradient") uniforms.u_shape = GrainGradientShapes[value as keyof typeof GrainGradientShapes]
        else if (key === "aspectRatio") uniforms.u_aspectRatio = PulsingBorderAspectRatios[value as keyof typeof PulsingBorderAspectRatios]
        else if (key === "shape" && item.shader === "warp") uniforms.u_shape = WarpPatterns[value as keyof typeof WarpPatterns]
        else if (typeof value === "number" || typeof value === "boolean") uniforms[`u_${key}`] = value
    }
    if (item.shader === "pulsing_border") {
        for (const side of ["Left", "Right", "Top", "Bottom"]) uniforms[`u_margin${side}`] = Number(params[`margin${side}`] || params.margin)
    }
    if (fragments[item.shader]?.includes("uniform sampler2D u_noiseTexture")) uniforms.u_noiseTexture = await loadNoise()
    return uniforms
}

export async function mountPaperShader(parent: HTMLElement, item: PaperShaderItem, preview: boolean, isCurrent = () => true) {
    const fragment = fragments[item.shader]
    if (!fragment) throw new Error("shader.unsupported")
    const uniforms = await getShaderUniforms(item)
    if (!isCurrent()) return undefined
    // Start stopped: the component sets speed after attaching lifecycle listeners.
    return new ShaderMount(parent, fragment, uniforms, { preserveDrawingBuffer: true }, 0, Number(item.params.frame || 0), 1, preview ? 320 * 180 : 1920 * 1080)
}
