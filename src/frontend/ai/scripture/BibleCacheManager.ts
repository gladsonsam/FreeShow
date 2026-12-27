import { get } from "svelte/store"
import type { MatchResult } from "../../../types/ai/Ai"
import { loadJsonBible } from "../../components/drawer/bible/scripture"
import { scriptures } from "../../stores"
import { ReferenceDetector, type BibleSearchDetector } from "./BibleSearchDetector"
import BibleSearchWorker from "./bibleSearch.worker?worker&inline"

export interface BibleCacheData {
    versePool: string[]
    verseToIdMap: Map<string, number>
    referenceIndex: Map<string, { bookName: string; chapterNumber: number; startVerseId: number; verseCount: number }>
    vocabPool: string[]
    vocabToIdMap: Map<string, number>
    wordIdf: Float32Array
    wordPostingsOffsets: Uint32Array
    wordPostings: Uint32Array
    verseTokensOffsets: Uint32Array
    verseTokens: Uint32Array
    bookNames: string[]
    refRegex: RegExp | null
    totalVerses: number
}

export type BibleReferenceData = Pick<BibleCacheData, "referenceIndex" | "bookNames" | "refRegex" | "vocabToIdMap" | "wordIdf" | "verseTokensOffsets" | "verseTokens">

/** Searches one Bible. A quote takes a while to find, so that is done away from the thread that draws the window. */
export type BibleSearch = Pick<BibleSearchDetector, "findReference" | "isReferenceBegun" | "isWithin" | "isSameChapter" | "findVerseBeingRead" | "findQuote">

export class BibleCacheManager {
    private static cachePromises: Map<string, Promise<BibleSearch | null>> = new Map()

    private static worker: Worker | null = null
    private static requests: Map<number, (result: any) => void> = new Map()
    private static latestRequest = 0

    public static getCache(bibleId: string): Promise<BibleSearch | null> {
        let promise = this.cachePromises.get(bibleId)
        if (!promise) {
            promise = this.load(bibleId)
            this.cachePromises.set(bibleId, promise)
        }
        return promise
    }

    private static async load(bibleId: string): Promise<BibleSearch | null> {
        const scriptureData = get(scriptures)[bibleId]
        if (!scriptureData || scriptureData?.api) return null

        const bible = (await loadJsonBible(bibleId))?.data
        if (!bible) return null

        // Copying a whole Bible at once would hold up the window.
        for (const book of bible.books) {
            this.getWorker().postMessage({ type: "book", bibleId, book })
            await new Promise((resolve) => setTimeout(resolve, 0))
        }
        // A reference must not wait for the search for a quote, and takes less time than asking the worker.
        const references = new ReferenceDetector((await this.request<BibleReferenceData>({ type: "build", bibleId }))!)

        return Object.assign(references, {
            findQuote: async (transcript: string, passage = "", isCancelled?: () => boolean) => {
                const match = await this.request<MatchResult>({ type: "search", bibleId, transcript, passage })
                return isCancelled?.() ? null : match
            }
        })
    }

    private static request<T>(message: object): Promise<T | null> {
        return new Promise((resolve) => {
            const request = ++this.latestRequest
            this.requests.set(request, resolve)
            this.getWorker().postMessage({ ...message, request })
        })
    }

    private static getWorker(): Worker {
        if (this.worker) return this.worker

        this.worker = new BibleSearchWorker()
        this.worker.onmessage = ({ data }: MessageEvent<{ request: number; result: unknown }>) => {
            this.requests.get(data.request)?.(data.result)
            this.requests.delete(data.request)
        }
        this.worker.onerror = (err) => console.error("Bible search failed:", err.message)
        return this.worker
    }

    /**
     * Preloads all local Bibles sequentially in the background without blocking frames.
     */
    public static preloadAllInBackground(bibleIds: string[]) {
        let index = 0
        const loadNext = () => {
            if (index >= bibleIds.length) return
            const id = bibleIds[index++]
            if (!this.cachePromises.has(id)) {
                this.getCache(id).then(() => {
                    if ("requestIdleCallback" in window) {
                        window.requestIdleCallback(loadNext)
                    } else {
                        setTimeout(loadNext, 50)
                    }
                })
            } else {
                loadNext()
            }
        }

        if ("requestIdleCallback" in window) {
            window.requestIdleCallback(loadNext)
        } else {
            setTimeout(loadNext, 100)
        }
    }
}
