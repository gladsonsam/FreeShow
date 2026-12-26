import type { Bible } from "json-bible/lib/Bible"
import { BibleSearchDetector } from "./BibleSearchDetector"
import { buildBibleCache } from "./buildBibleCache"

type Search = { type: "search"; request: number; bibleId: string; transcript: string; currentlyOutputted: string; referencesOnly: boolean }
type Message = { type: "book"; bibleId: string; book: Bible["books"][number] } | { type: "build"; request: number; bibleId: string } | Search

const books = new Map<string, Bible["books"]>()
const detectors = new Map<string, BibleSearchDetector>()
let latestTranscript = "" // a search for a quote is pointless once more has been said

async function search({ bibleId, transcript, currentlyOutputted, referencesOnly }: Search) {
    if (!referencesOnly) latestTranscript = transcript
    const isCancelled = () => !referencesOnly && transcript !== latestTranscript
    return (await detectors.get(bibleId)?.search(transcript, currentlyOutputted, isCancelled, referencesOnly)) || null
}

self.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (data.type === "book") {
        books.set(data.bibleId, [...(books.get(data.bibleId) || []), data.book])
        return
    }

    let match: Awaited<ReturnType<typeof search>> = null
    try {
        if (data.type === "build") {
            detectors.set(data.bibleId, new BibleSearchDetector(await buildBibleCache({ books: books.get(data.bibleId) || [] })))
            books.delete(data.bibleId)
        } else match = await search(data)
    } catch (err) {
        console.error("Bible search failed:", err)
    }
    self.postMessage({ request: data.request, match })
}
