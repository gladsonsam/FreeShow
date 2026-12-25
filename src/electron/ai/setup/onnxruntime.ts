import { execFileSync } from "child_process"
import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import type { DownloadManager } from "./DownloadManager"

// Following lyrics needs letter likelihoods, which sherpa-onnx does not give out, so that model
// runs on ONNX Runtime itself. Never load both in one process: on Windows their libraries share a name.
const VERSION = "1.31.1"
const PACKAGES = {
    "onnxruntime-common": "F+nnYNiQtmNJ95V6R/isBJqiVpdANCrsMEg1OaF+Bkbl3GAtzWLR7Ng17Ld0QtYtYJyotOHPJzOQn1Y6PLZjpg==",
    "onnxruntime-node": "ijnSghbDHVWaQ2nDPmVccPlCHI8kH1Mx1aJ4a/qzRP16bBcVs4E3EqZQKZCkhWnbqN1tuQWxagimFtDpbPYYQw=="
}
const TARGETS = ["win32/x64", "win32/arm64", "darwin/arm64", "linux/x64", "linux/arm64"]
const target = `${process.platform}/${process.arch}`
const binding = `bin/napi-v6/${target}/onnxruntime_binding.node`

export const isOnnxPlatformSupported = () => TARGETS.includes(target)

export function isOnnxRuntimeReady(runtimeDir: string): boolean {
    const modules = path.join(runtimeDir, "node_modules")
    return fs.existsSync(path.join(modules, "onnxruntime-common", "package.json")) && fs.existsSync(path.join(modules, "onnxruntime-node", binding))
}

export async function ensureOnnxRuntime(runtimeDir: string, dlm: DownloadManager): Promise<void> {
    if (isOnnxRuntimeReady(runtimeDir)) return

    for (const [name, sha512] of Object.entries(PACKAGES)) {
        const dest = path.join(runtimeDir, "node_modules", name)
        const tgz = path.join(runtimeDir, `${name}-${VERSION}.tgz`)
        try {
            console.info(`[onnxruntime] Downloading ${name} v${VERSION}...`)
            await dlm.downloadFile(`https://registry.npmjs.org/${name}/-/${name}-${VERSION}.tgz`, tgz)
            const hash = createHash("sha512")
                .update(await fs.promises.readFile(tgz))
                .digest("base64")
            if (hash !== sha512) throw new Error(`${name} failed integrity verification`)
            fs.mkdirSync(dest, { recursive: true })
            // the package holds every platform
            const others = TARGETS.filter((other) => other !== target).map((other) => `--exclude=*/napi-v6/${other}/*`)
            execFileSync("tar", [...others, "-xzf", tgz, "-C", dest, "--strip-components=1"])
        } finally {
            dlm.safeUnlink(tgz)
        }
    }
    console.info("[onnxruntime] Runtime ready.")
}

export function loadOnnx(runtimeDir?: string): any {
    if (!runtimeDir) throw new Error("The recognition runtime is missing")
    return require(path.join(runtimeDir, "node_modules", "onnxruntime-node"))
}
