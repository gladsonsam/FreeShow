import type { Bible } from "json-bible/lib/Bible"
import type { MatchResult } from "../../../types/ai/Ai"
import type { BibleReferenceData } from "./BibleCacheManager"
import { BibleSearchDetector } from "./BibleSearchDetector"
import { buildBibleCache } from "./buildBibleCache"

type Search = { type: "search"; request: number; bibleId: string; transcript: string; passage: string }
type Message = { type: "book"; bibleId: string; book: Bible["books"][number] } | { type: "build"; request: number; bibleId: string } | Search

const books = new Map<string, Bible["books"]>()
const detectors = new Map<string, BibleSearchDetector>()
let latestTranscript = "" // a search for a quote is pointless once more has been said

async function build(bibleId: string): Promise<BibleReferenceData> {
    const cache = await buildBibleCache({ books: books.get(bibleId) || [] })
    books.delete(bibleId)
    detectors.set(bibleId, new BibleSearchDetector(cache))
    const { referenceIndex, bookNames, refRegex, vocabToIdMap, wordIdf, verseTokensOffsets, verseTokens } = cache
    return { referenceIndex, bookNames, refRegex, vocabToIdMap, wordIdf, verseTokensOffsets, verseTokens }
}

async function search({ bibleId, transcript, passage }: Search) {
    latestTranscript = transcript
    return (await detectors.get(bibleId)?.findQuote(transcript, passage, () => transcript !== latestTranscript)) || null
}

self.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (data.type === "book") {
        books.set(data.bibleId, [...(books.get(data.bibleId) || []), data.book])
        return
    }

    let result: BibleReferenceData | MatchResult | null = null
    try {
        result = data.type === "build" ? await build(data.bibleId) : await search(data)
    } catch (err) {
        console.error("Bible search failed:", err)
    }
    self.postMessage({ request: data.request, result })
}
