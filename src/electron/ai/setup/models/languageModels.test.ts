import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("./pinnedModel", () => ({ pinnedModelSetup: vi.fn() }))

const original = { platform: process.platform, arch: process.arch }
const setComputer = (computer: { platform: string; arch: string }) => {
    for (const [key, value] of Object.entries(computer)) Object.defineProperty(process, key, { value })
}
async function filesOn(platform: string, arch: string) {
    setComputer({ platform, arch })
    vi.resetModules()
    const { LANGUAGE_MODELS, languageModel, isLanguageModelSupported } = await import("./languageModels")
    return { supported: isLanguageModelSupported(), models: LANGUAGE_MODELS.map((id) => languageModel(id)!) }
}

describe("models for one language", () => {
    afterEach(() => setComputer(original))

    it.each([
        ["win32", "x64", "openvino"],
        ["win32", "arm64", "onnxruntime"],
        ["darwin", "arm64", "onnxruntime"],
        ["darwin", "x64", "onnxruntime"],
        ["linux", "x64", "onnxruntime"],
        ["linux", "arm64", "onnxruntime"]
    ])("run on %s %s with %s, and download every file they open", async (platform, arch, runtime) => {
        const { supported, models } = await filesOn(platform, arch)
        expect(supported).toBe(true)
        expect(new Set(models.map(({ files }) => files.runtime))).toEqual(new Set(["sherpa-onnx", runtime]))
        for (const { files, pinned } of models) {
            const downloaded = pinned.map(({ file }) => file)
            expect(downloaded).toContain(files.encoder)
            if (files.decoder) expect(downloaded).toContain(files.decoder)
        }
    })
    it("are not offered on a 32-bit computer", async () => {
        expect((await filesOn("win32", "ia32")).supported).toBe(false)
    })
})
