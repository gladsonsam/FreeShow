import { execFileSync } from "child_process"
import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import type { DownloadManager } from "./DownloadManager"

// Runs the same models as OpenVINO on any 64-bit computer, on the processor alone.
// This is the last version that is made for a Mac with an Intel processor.
const VERSION = "1.23.2"
const PACKAGES = {
    "onnxruntime-common": "e4b16c0bd0ee933a76595ea434760b373a7cb13e95d3622e6cb09bcf0d9777a5f918e96beb98005fac62270ca2d94449a25fecef581a40b0b91760b6e40011db",
    "onnxruntime-node": "3814ec1b45bc75d05539e555572721a55052f3b03d615e6c6b6849ea5734db94fdecb7be278bfef8fc120b85c5b350bad925b235da1fd0c8782af9d982db786b"
}
const TARGETS = ["win32-x64", "win32-arm64", "darwin-x64", "darwin-arm64", "linux-x64", "linux-arm64"]
const NATIVE = `bin/napi-v6/${process.platform}/${process.arch}`

// next to each other in a node_modules folder, where one finds the other
const packageDir = (runtimeDir: string, name: string) => path.join(runtimeDir, "node_modules", name)

export const isOnnxruntimePlatformSupported = () => TARGETS.includes(`${process.platform}-${process.arch}`)

export function isOnnxruntimeReady(runtimeDir: string): boolean {
    return fs.existsSync(path.join(packageDir(runtimeDir, "onnxruntime-common"), "package.json")) && fs.existsSync(path.join(packageDir(runtimeDir, "onnxruntime-node"), NATIVE, "onnxruntime_binding.node"))
}

export async function ensureOnnxruntime(runtimeDir: string, dlm: DownloadManager): Promise<void> {
    if (isOnnxruntimeReady(runtimeDir)) return

    for (const [name, hash] of Object.entries(PACKAGES)) {
        const archive = path.join(runtimeDir, `${name}-${VERSION}.tgz`)
        try {
            console.info(`[onnxruntime] Downloading ${name}...`)
            await dlm.downloadFile(`https://registry.npmjs.org/${name}/-/${name}-${VERSION}.tgz`, archive)
            const found = createHash("sha512")
                .update(await fs.promises.readFile(archive))
                .digest("hex")
            if (found !== hash) throw new Error(`${name} failed integrity verification`)
            const dest = packageDir(runtimeDir, name)
            fs.mkdirSync(dest, { recursive: true })
            // it holds the files for every system, of which one is enough
            const parts = name === "onnxruntime-node" ? ["package/package.json", "package/dist", `package/${NATIVE}`] : []
            execFileSync("tar", ["-xzf", archive, "-C", dest, "--strip-components=1", ...parts])
        } finally {
            dlm.safeUnlink(archive)
        }
    }
    console.info("[onnxruntime] Runtime ready.")
}

export function loadOnnxruntime(runtimeDir?: string): any {
    if (!runtimeDir) throw new Error("The recognition runtime is missing")
    return require(packageDir(runtimeDir, "onnxruntime-node"))
}
