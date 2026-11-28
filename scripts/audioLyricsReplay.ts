// End-to-end audio harness: FFmpeg -> production recognition driver -> app matcher -> song/slides.
import { createHash } from "node:crypto"
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { replayAudioFile } from "../src/electron/ai/stt/replayAudioFile"
import { AudioLyricsSession } from "../src/frontend/audio/lyrics/audioLyricsSession"
import { lyricSlides } from "../src/frontend/audio/lyrics/lyricSlides"
const args = process.argv.slice(2)
const option = (name: string) => args[args.indexOf(name) + 1]
async function main() {
    for (const flag of ["--audio", "--library", "--models", "--output"]) if (!args.includes(flag) || !option(flag)) throw new Error(`Required: ${flag}`)
    const audio = resolve(option("--audio")),
        library = resolve(option("--library")),
        output = resolve(option("--output")),
        models = resolve(option("--models"))
    if (audio.includes("2026-11-20")) throw new Error("November 20 remains held out; freeze an evaluation protocol before processing it.")
    if (existsSync(output)) throw new Error("Choose a new output directory")
    const source = JSON.parse(readFileSync(library, "utf8").replace(/^\uFEFF/, ""))
    const records = source.songs
    if (!Array.isArray(records)) throw new Error("Expected full library export with songs array")
    const counts = new Map<string, number>()
    for (const song of records) counts.set(song.id, (counts.get(song.id) || 0) + 1)
    const documents = records.filter((s: any) => s.has_text && counts.get(s.id) === 1).map((s: any) => ({ id: s.id, title: s.title, text: s.lyric_text, slides: lyricSlides(s.show_data) }))
    const started = performance.now()
    const session = new AudioLyricsSession(documents)
    mkdirSync(output, { recursive: true })
    const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")
    writeFileSync(
        join(output, "config.json"),
        JSON.stringify(
            {
                audio,
                audioSha256: hash(audio),
                library,
                librarySha256: hash(library),
                models,
                engine: args.includes("--engine") ? option("--engine") : "nemotron",
                language: "en",
                blockMs: 100,
                sampleFormat: "16kHz mono signed int16",
                searchableSongs: session.size,
                duplicateIdsExcluded: [...counts].filter(([, n]) => n > 1).map(([id]) => id),
                slideLayouts: "current exported active layouts; historical layouts and ideal cues unverified",
                recognitionCodeSha256: hash("src/frontend/audio/lyrics/songRecognition.ts"),
                driverCodeSha256: hash(args.includes("--engine") && option("--engine") === "whisper" ? "src/electron/ai/stt/models/WhisperLyricsDriver.ts" : "src/electron/ai/stt/models/NemotronDriver.ts"),
                nativeVersion: JSON.parse(readFileSync("node_modules/sherpa-onnx-node/package.json", "utf8")).version
            },
            null,
            2
        )
    )
    for (const file of ["scripts/audioLyricsReplay.ts", "src/electron/ai/stt/replayAudioFile.ts", "src/frontend/audio/lyrics/audioLyricsSession.ts", "src/frontend/audio/lyrics/lyricSlides.ts", "src/frontend/audio/lyrics/songRecognition.ts", "src/frontend/audio/lyrics/songVersions.ts", "src/electron/ai/stt/models/NemotronDriver.ts", "src/electron/ai/stt/models/WhisperLyricsDriver.ts"]) writeFileSync(join(output, basename(file)), readFileSync(file))
    const events = createWriteStream(join(output, "events.jsonl"), { flags: "wx" })
    let count = 0
    try {
        const result = await replayAudioFile({
            file: audio,
            modelDir: models,
            language: "en",
            engine: args.includes("--engine") && option("--engine") === "whisper" ? "whisper" : "nemotron",
            onSegment: (segment, processedMs) => {
                const event = session.receive(segment)
                events.write(JSON.stringify({ ...event, processedAudioMs: processedMs, wallElapsedMs: performance.now() - started, annotationStatus: "unverified engine prediction" }) + "\n")
                count++
            },
            onProgress: (ms) => {
                if (Math.round(ms) % 30000 === 0) console.log(`${basename(audio)}: ${Math.round(ms / 1000)}s audio; ${count} events; ${Math.round((performance.now() - started) / 1000)}s elapsed`)
            }
        })
        writeFileSync(join(output, "summary.json"), JSON.stringify({ ...result, events: count, wallElapsedMs: performance.now() - started, accuracy: null, slideAccuracy: null, note: "Actual audio through production decoder and matcher. No certified full-service song/slide cues yet." }, null, 2))
    } finally {
        await new Promise<void>((r) => events.end(r))
    }
}
main().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
