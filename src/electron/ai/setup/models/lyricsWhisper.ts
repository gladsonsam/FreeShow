import fs from "node:fs"
import path from "node:path"
import { DownloadManager } from "../DownloadManager"
import { ensureSherpaRuntime, isSherpaPlatformSupported, isSherpaRuntimeReady } from "../sherpa-onnx"
const REVISION = "8c31d28503847560985df21f90e14f0c736e075e"
export const LYRICS_WHISPER_FILES = [
    { file: "medium-encoder.int8.onnx", sha256: "1c54582b4d829de0089f6cb63bbbdb3bf7555398bacaf855fbecf1a84dfd193e" },
    { file: "medium-decoder.int8.onnx", sha256: "595d00a338a365a7bfa0ca7f296cabc639583bef770ab6130df90f49a6412747" },
    { file: "medium-tokens.txt", sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126" }
]
export class LyricsWhisperSetupManager {
    private static download = new DownloadManager("lyrics-whisper", "Auto Lyrics singing model")
    static getDownloadManager() {
        return this.download
    }
    static isPlatformSupported() {
        return isSherpaPlatformSupported()
    }
    static async checkIntegrity(directory: string): Promise<"ok" | "missing" | "outdated"> {
        if (!isSherpaRuntimeReady(path.resolve(directory, "..", "..", "sherpa-onnx"))) return "missing"
        for (const file of LYRICS_WHISPER_FILES) {
            const target = path.join(directory, file.file)
            if (!fs.existsSync(target)) return "missing"
            if ((await this.download.computeSha256(target)) !== file.sha256) return "outdated"
        }
        return "ok"
    }
    static async downloadEngine(directory: string) {
        for (const file of LYRICS_WHISPER_FILES) {
            const target = path.join(directory, file.file)
            if (fs.existsSync(target)) {
                if ((await this.download.computeSha256(target)) !== file.sha256) return this.download.reportError(`Existing ${file.file} failed integrity verification.`)
                continue
            }
            try {
                await this.download.downloadFile(`https://huggingface.co/csukuangfj/sherpa-onnx-whisper-medium/resolve/${REVISION}/${file.file}`, target)
                if ((await this.download.computeSha256(target)) !== file.sha256) return this.download.reportError(`Downloaded ${file.file} failed integrity verification.`)
            } catch (error) {
                return this.download.reportError(this.download.errorMessage(error))
            }
        }
        try {
            await ensureSherpaRuntime(path.resolve(directory, "..", "..", "sherpa-onnx"), this.download)
        } catch (error) {
            return this.download.reportError(`Failed to download recognition runtime: ${this.download.errorMessage(error)}`)
        }
        return this.download.reportComplete()
    }
    static cancelEngineDownload() {
        this.download.cancel()
    }
}
