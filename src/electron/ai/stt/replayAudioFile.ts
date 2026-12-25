// Runs the production streaming decoder against a real recording. No microphone, outputs,
// model downloads, enhancement, cached transcripts, or whole-file lookahead in recognition.
import { spawn } from "node:child_process"
import { setImmediate as yieldTurn } from "node:timers/promises"
import { LyricsDriver } from "./models/LyricsDriver"
import { NemotronDriver } from "./models/NemotronDriver"
import { ParakeetDriver } from "./models/ParakeetDriver"
import { WhisperLyricsDriver } from "./models/WhisperLyricsDriver"
import type { HeardWindow, TranscriberSegment } from "./sttHelper"
export interface AudioReplayOptions {
    file: string
    modelDir: string
    runtimeDir?: string
    ffmpeg?: string
    language?: string
    fromMs?: number
    toMs?: number
    signal?: AbortSignal
    onSegment: (segment: TranscriberSegment, processedMs: number) => void
    onWindow?: (window: HeardWindow) => void // parakeet and lyrics only
    engine?: "nemotron" | "whisper" | "parakeet" | "lyrics"
    onProgress?: (processedMs: number) => void
}
export async function replayAudioFile(options: AudioReplayOptions) {
    let processedMs = 0
    let driverError = ""
    const optionsForDriver = {
        modelDir: options.modelDir,
        runtimeDir: options.runtimeDir,
        language: options.language || "en",
        decodeLanguage: options.language || "en",
        onSegment: (segment: TranscriberSegment) => options.onSegment(segment, processedMs),
        onError: (error: string) => {
            driverError = error
        }
    }
    const Driver = { nemotron: NemotronDriver, whisper: WhisperLyricsDriver, parakeet: ParakeetDriver, lyrics: LyricsDriver }[options.engine || "nemotron"]
    const driver = new Driver({ ...optionsForDriver, onWindow: options.onWindow })
    await driver.start()
    if (driver instanceof LyricsDriver) driver.follow(true)
    const process = spawn(options.ffmpeg || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", ...(options.fromMs ? ["-ss", String(options.fromMs / 1000)] : []), ...(options.toMs ? ["-t", String((options.toMs - (options.fromMs || 0)) / 1000)] : []), "-i", options.file, "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    let stderr = ""
    process.stderr.on("data", (data) => {
        stderr = (stderr + data.toString()).slice(-4000)
    })
    const completion = new Promise<void>((resolve, reject) => {
        process.once("error", reject)
        process.once("close", (code) => (code === 0 ? resolve() : reject(new Error(options.signal?.aborted ? "Replay cancelled" : `Audio decoder failed (${code}): ${stderr}`))))
    })
    // Install a rejection handler immediately while consuming stdout.
    void completion.catch(() => {})
    const cancel = () => process.kill()
    options.signal?.addEventListener("abort", cancel, { once: true })
    let remainder = Buffer.alloc(0)
    let blocks = 0
    try {
        if (options.signal?.aborted) throw new Error("Replay cancelled")
        for await (const chunk of process.stdout) {
            remainder = Buffer.concat([remainder, chunk])
            while (remainder.length >= 3200) {
                if (options.signal?.aborted) throw new Error("Replay cancelled")
                const block = remainder.subarray(0, 3200)
                remainder = remainder.subarray(3200)
                processedMs += 100
                driver.pushAudio(block)
                if (driver instanceof LyricsDriver) await driver.settled()
                if (driverError) throw new Error(driverError)
                if (++blocks % 10 === 0) options.onProgress?.(processedMs)
                await yieldTurn()
            }
        }
        await completion
        if (remainder.length >= 2) {
            processedMs += Math.floor(remainder.length / 2) / 16
            driver.pushAudio(remainder.subarray(0, remainder.length - (remainder.length % 2)))
        }
        await driver.stop()
        if (driverError) throw new Error(driverError)
        options.onProgress?.(processedMs)
        return { processedMs }
    } finally {
        options.signal?.removeEventListener("abort", cancel)
        process.kill()
        await driver.stop()
    }
}
