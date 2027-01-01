import type { Bible } from "json-bible/lib/Bible"
import type { MatchResult } from "../../../types/ai/Ai"
import { SoundSearch } from "../text/SoundSearch"
import type { BibleReferenceData, SoundQuote } from "./BibleCacheManager"
import { BibleSearchDetector } from "./BibleSearchDetector"
import { buildBibleCache } from "./buildBibleCache"

type Search = {
    type: "search"
    request: number
    bibleId: string
    transcript: string
    passage: string
}
type SoundSearchMessage = {
    type: "sound"
    request: number
    bibleId: string
    said: string
    chapter?: { book: number; chapter: number }
}
type Message = { type: "book"; bibleId: string; book: Bible["books"][number] } | { type: "build"; request: number; bibleId: string } | { type: "buildSounds"; request: number; bibleId: string } | Search | SoundSearchMessage

const books = new Map<string, Bible["books"]>()
const detectors = new Map<string, BibleSearchDetector>()
const sounds = new Map<
    string,
    {
        search: SoundSearch
        chapters: { book: number; chapter: number; verses: [number, number][] }[]
    }
>()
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

function buildSounds(bibleId: string) {
    const chapters = (books.get(bibleId) || []).flatMap((book) =>
        book.chapters.map(({ number, verses }) => ({
            book: Number(book.number), // as text in some files
            chapter: Number(number),
            verses
        }))
    )
    books.delete(bibleId)
    const search = new SoundSearch(
        chapters.map(({ verses }) => ({
            parts: verses.map(({ text }) => text.replace(/<[^>]*>/g, " "))
        }))
    )
    sounds.set(bibleId, {
        search,
        chapters: chapters.map((data) => ({
            ...data,
            // some Bibles have several verses in one
            verses: data.verses.map(({ number, endNumber }): [number, number] => [Number(number), Number(endNumber || number)])
        }))
    })
}

const AT_HAND = 1.2 // verses quote each other, and the passage at hand is likelier
function findSound({ bibleId, said, chapter: current }: SoundSearchMessage): SoundQuote | null {
    const { search, chapters } = sounds.get(bibleId) || {}
    const isAtHand = (text: number) => !!current && chapters![text].book === current.book && chapters![text].chapter === current.chapter
    const found = search?.find(said, (text) => (isAtHand(text) ? AT_HAND : 1))
    if (!found) return null
    const { book, chapter, verses } = chapters![found.text]
    const [verse, lastVerse] = verses[found.part]
    return {
        book,
        chapter,
        verse,
        lastVerse,
        left: found.left,
        score: found.score
    }
}

self.onmessage = async ({ data }: MessageEvent<Message>) => {
    if (data.type === "book") {
        books.set(data.bibleId, [...(books.get(data.bibleId) || []), data.book])
        return
    }

    let result: BibleReferenceData | MatchResult | SoundQuote | null = null
    try {
        if (data.type === "build") result = await build(data.bibleId)
        else if (data.type === "buildSounds") buildSounds(data.bibleId)
        else if (data.type === "sound") result = findSound(data)
        else result = await search(data)
    } catch (err) {
        console.error("Bible search failed:", err)
    }
    self.postMessage({ request: data.request, result })
}
