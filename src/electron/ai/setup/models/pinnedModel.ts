import fs from "node:fs"
import path from "node:path"
import { DownloadManager } from "../DownloadManager"
import { ensureOnnxruntime, isOnnxruntimePlatformSupported, isOnnxruntimeReady } from "../onnxruntime"
import { ensureOpenvino, isOpenvinoPlatformSupported, isOpenvinoReady } from "../openvino"
import { ensureSherpaRuntime, isSherpaPlatformSupported, isSherpaRuntimeReady } from "../sherpa-onnx"

interface PinnedFile {
    file: string
    sha256: string
}

export const RUNTIMES = {
    "sherpa-onnx": { ensure: ensureSherpaRuntime, isReady: isSherpaRuntimeReady, isSupported: isSherpaPlatformSupported },
    openvino: { ensure: ensureOpenvino, isReady: isOpenvinoReady, isSupported: isOpenvinoPlatformSupported },
    onnxruntime: { ensure: ensureOnnxruntime, isReady: isOnnxruntimeReady, isSupported: isOnnxruntimePlatformSupported }
}
export type SpeechRuntime = keyof typeof RUNTIMES

// A speech model downloaded from one fixed revision, with every file checked.
export function pinnedModelSetup(id: string, name: string, url: string, files: PinnedFile[], runtimeName: SpeechRuntime = "sherpa-onnx") {
    const runtime = RUNTIMES[runtimeName]
    const download = new DownloadManager(id, name)
    const runtimeDir = (directory: string) => path.resolve(directory, "..", "..", runtimeName)
    const isValid = async ({ file, sha256 }: PinnedFile, directory: string) => (await download.computeSha256(path.join(directory, file))) === sha256

    return {
        getDownloadManager: () => download,
        isPlatformSupported: () => runtime.isSupported(),
        async checkIntegrity(directory: string): Promise<"ok" | "missing" | "outdated"> {
            if (!runtime.isReady(runtimeDir(directory))) return "missing"
            for (const entry of files) {
                if (!fs.existsSync(path.join(directory, entry.file))) return "missing"
                if (!(await isValid(entry, directory))) return "outdated"
            }
            return "ok"
        },
        async downloadEngine(directory: string) {
            for (const entry of files) {
                const target = path.join(directory, entry.file)
                const existed = fs.existsSync(target)
                try {
                    if (!existed) await download.downloadFile(`${url}/${entry.file}`, target)
                    if (!(await isValid(entry, directory))) return download.reportError(`${existed ? "Existing" : "Downloaded"} ${entry.file} failed integrity verification.`)
                } catch (error) {
                    return download.reportError(download.errorMessage(error))
                }
            }
            try {
                await runtime.ensure(runtimeDir(directory), download)
            } catch (error) {
                return download.reportError(`Failed to download recognition runtime: ${download.errorMessage(error)}`)
            }
            return download.reportComplete()
        },
        cancelEngineDownload: () => download.cancel()
    }
}
