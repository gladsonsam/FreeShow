import { get } from "svelte/store"
import type { MatchResult } from "../../../types/ai/Ai"
import { loadJsonBible } from "../../components/drawer/bible/scripture"
import { scriptures } from "../../stores"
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

/** Searches one Bible, away from the thread that draws the window: a quote takes a while to find. */
export interface BibleSearch {
    search(transcript: string, currentlyOutputted: string, isCancelled?: () => boolean, referencesOnly?: boolean): Promise<MatchResult | null>
}

export class BibleCacheManager {
    private static cachePromises: Map<string, Promise<BibleSearch | null>> = new Map()

    private static worker: Worker | null = null
    private static requests: Map<number, (match: MatchResult | null) => void> = new Map()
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
        await this.request({ type: "build", bibleId })

        return {
            search: async (transcript, currentlyOutputted, isCancelled, referencesOnly = false) => {
                const match = await this.request({ type: "search", bibleId, transcript, currentlyOutputted, referencesOnly })
                return isCancelled?.() ? null : match
            }
        }
    }

    private static request(message: object): Promise<MatchResult | null> {
        return new Promise((resolve) => {
            const request = ++this.latestRequest
            this.requests.set(request, resolve)
            this.getWorker().postMessage({ ...message, request })
        })
    }

    private static getWorker(): Worker {
        if (this.worker) return this.worker

        this.worker = new BibleSearchWorker()
        this.worker.onmessage = ({ data }: MessageEvent<{ request: number; match: MatchResult | null }>) => {
            this.requests.get(data.request)?.(data.match)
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
