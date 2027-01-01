import { execFileSync } from "child_process"
import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import type { DownloadManager } from "./DownloadManager"

// Following lyrics needs letter likelihoods, which sherpa-onnx does not give out. OpenVINO runs that
// model on the graphics of an Intel processor, several times faster than on its cores.
const VERSION = "2026.5.1"
const PACKAGE = { url: `https://registry.npmjs.org/openvino-node/-/openvino-node-${VERSION}.tgz`, algorithm: "sha512", hash: "b6a04f698b629b0465ecb037e245f15984cfb12bc0d9e7528f7558a911bf3895463e5f88d2547eaca2013f4ebe8dfb5c42597e237fadf12a78571f74b699c29a" }
const RUNTIMES: Record<string, string> = {
    "win32-x64": "3ff6d56a939cbc4b3192c4a02406f66497fef3a72ee99dd9184f7141ff4d98ec",
    "darwin-arm64": "0233aa03a9e81fc47cc0bd9f8d81d7b09384a9add1e8dba3ef733b71cf7f3284",
    "linux-x64": "a6db173d7c200a9e6e11e5f56e57f447ae09642f10409b630bd32ea7d6459801",
    "linux-arm64": "b1ef614063dd1a834db6832a260c6b2b0e501e71671d578ea7bbbf49c6318bfb"
}
const target = `${process.platform}-${process.arch}`
const packageDir = (runtimeDir: string) => path.join(runtimeDir, "openvino-node")

// Inside Electron on Linux it crashes at its first call: memory taken from one allocator is given back
// to the other. Seen with Electron 45 and OpenVINO 2026.5; try again after an update of either.
const isCrashing = process.platform === "linux" && !!process.versions.electron

export const isOpenvinoPlatformSupported = () => target in RUNTIMES && !isCrashing

export function isOpenvinoReady(runtimeDir: string): boolean {
    return ["package.json", "bin/ov_node_addon.node"].every((file) => fs.existsSync(path.join(packageDir(runtimeDir), file)))
}

export async function ensureOpenvino(runtimeDir: string, dlm: DownloadManager): Promise<void> {
    if (isOpenvinoReady(runtimeDir)) return

    const [platform, arch] = target.split("-")
    const native = { url: `https://storage.openvinotoolkit.org/repositories/openvino/nodejs_bindings/${VERSION}/${platform}/openvino_nodejs_bindings_${platform}_${VERSION}_${arch}.tar.gz`, algorithm: "sha256", hash: RUNTIMES[target] }
    for (const { url, algorithm, hash, dest, strip } of [
        { ...PACKAGE, dest: packageDir(runtimeDir), strip: 1 },
        { ...native, dest: path.join(packageDir(runtimeDir), "bin"), strip: 0 }
    ]) {
        const archive = path.join(runtimeDir, path.basename(url))
        try {
            console.info(`[openvino] Downloading ${path.basename(url)}...`)
            await dlm.downloadFile(url, archive)
            const found = createHash(algorithm)
                .update(await fs.promises.readFile(archive))
                .digest("hex")
            if (found !== hash) throw new Error(`${path.basename(url)} failed integrity verification`)
            fs.mkdirSync(dest, { recursive: true })
            execFileSync("tar", ["-xzf", archive, "-C", dest, `--strip-components=${strip}`])
        } finally {
            dlm.safeUnlink(archive)
        }
    }
    console.info("[openvino] Runtime ready.")
}

export function loadOpenvino(runtimeDir?: string): any {
    if (!runtimeDir) throw new Error("The recognition runtime is missing")
    return require(packageDir(runtimeDir)).addon
}
