import type { Bible } from "json-bible/lib/Bible"
import { bookKey, escapePattern, LETTER, plainText, WORD_START } from "../text/words"
import type { BibleCacheData } from "./BibleCacheManager"
import { CHAPTER_PATTERN, ORDINAL_PREFIX_PATTERN, VERSE_PATTERN } from "./referenceDictionary"

export function tokenizeText(text: string): string[] {
    if (!text || typeof text !== "string") return []
    return plainText(text)
        .replace(/['’`\-_]/g, " ")
        .replace(/[^\p{L}\p{M}\p{N}\s]/gu, "")
        .split(/\s+/)
        .filter((w) => w.length > 1)
}

/**
 * Non-blocking cache construction using yield-to-main-thread scheduling.
 */
export async function buildBibleCache(bible: { books: Bible["books"] }): Promise<BibleCacheData> {
    const versePool: string[] = []
    const verseToIdMap: Map<string, number> = new Map()
    const referenceIndex: BibleCacheData["referenceIndex"] = new Map()
    const vocabPool: string[] = []
    const vocabToIdMap: Map<string, number> = new Map()
    const bookNames: string[] = []
    let totalVerses = 0

    const tempPostingsMap: Map<number, number[]> = new Map()
    const tempVerseTokensMap: number[][] = []

    let lastYield = performance.now()
    const maybeYield = async () => {
        if (performance.now() - lastYield > 8) {
            // Yield frame if execution takes >8ms
            await new Promise((resolve) => setTimeout(resolve, 0))
            lastYield = performance.now()
        }
    }

    // Pass 1: Build verse pool and reference indices asynchronously
    for (const book of bible.books) {
        bookNames.push(book.name)
        for (const chapter of book.chapters) {
            const refKey = `${bookKey(book.name)} ${chapter.number}`
            const startVerseId = totalVerses
            let chapterVerseCount = 0

            for (const verse of chapter.verses) {
                const verseRef = `${book.name} ${chapter.number}:${verse.number}`
                const verseId = totalVerses

                versePool.push(verseRef)
                verseToIdMap.set(verseRef.toLowerCase(), verseId)
                totalVerses++
                chapterVerseCount++

                const rawTokens = tokenizeText(verse.text)
                const verseTokenIds: number[] = []
                const uniqueWordIds = new Set<number>()

                for (const word of rawTokens) {
                    let wordId = vocabToIdMap.get(word)
                    if (wordId === undefined) {
                        wordId = vocabPool.length
                        vocabToIdMap.set(word, wordId)
                        vocabPool.push(word)
                    }
                    verseTokenIds.push(wordId)
                    uniqueWordIds.add(wordId)
                }

                tempVerseTokensMap.push(verseTokenIds)

                for (const wordId of uniqueWordIds) {
                    let list = tempPostingsMap.get(wordId)
                    if (!list) {
                        list = []
                        tempPostingsMap.set(wordId, list)
                    }
                    list.push(verseId)
                }
            }

            referenceIndex.set(refKey, {
                bookName: book.name,
                // some files have them as text
                bookNumber: Number(book.number),
                chapterNumber: Number(chapter.number),
                startVerseId,
                verseCount: chapterVerseCount
            })
        }
        await maybeYield()
    }

    // Pass 2: Pack vocabulary IDFs & word postings into typed arrays
    const vocabSize = vocabPool.length
    const wordIdf = new Float32Array(vocabSize)
    const wordPostingsOffsets = new Uint32Array(vocabSize + 1)

    let totalPostingsCount = 0
    for (let wordId = 0; wordId < vocabSize; wordId++) {
        const list = tempPostingsMap.get(wordId) || []
        wordPostingsOffsets[wordId] = totalPostingsCount
        totalPostingsCount += list.length

        const docFreq = list.length
        wordIdf[wordId] = Math.log((totalVerses + 1) / (docFreq + 1))
    }
    wordPostingsOffsets[vocabSize] = totalPostingsCount

    const wordPostings = new Uint32Array(totalPostingsCount)
    for (let wordId = 0; wordId < vocabSize; wordId++) {
        const list = tempPostingsMap.get(wordId) || []
        const offset = wordPostingsOffsets[wordId]
        for (let i = 0; i < list.length; i++) {
            wordPostings[offset + i] = list[i]
        }
    }

    await maybeYield()

    // Pass 3: Pack verse tokens
    const verseTokensOffsets = new Uint32Array(totalVerses + 1)
    let totalVerseTokensCount = 0

    for (let verseId = 0; verseId < totalVerses; verseId++) {
        const tokens = tempVerseTokensMap[verseId] || []
        verseTokensOffsets[verseId] = totalVerseTokensCount
        totalVerseTokensCount += tokens.length
    }
    verseTokensOffsets[totalVerses] = totalVerseTokensCount

    const verseTokens = new Uint32Array(totalVerseTokensCount)
    for (let verseId = 0; verseId < totalVerses; verseId++) {
        const tokens = tempVerseTokensMap[verseId] || []
        const offset = verseTokensOffsets[verseId]
        for (let i = 0; i < tokens.length; i++) {
            verseTokens[offset + i] = tokens[i]
        }
    }

    const bookPattern = bookNames.map((name) => escapePattern(bookKey(name)).replace(/\s+/g, "\\s+")).join("|")
    const numbered = `(?:(?:[1-3]|${ORDINAL_PREFIX_PATTERN})\\s+)?`
    const refRegex = new RegExp(`${WORD_START}(${numbered}(?:${bookPattern}))(?!${LETTER})\\s*(?:${CHAPTER_PATTERN})?\\s*(\\d+)(?:[\\s,:.]+(?:${VERSE_PATTERN})?\\s*(\\d+)(?:\\s*[-–—]\\s*(\\d+))?)?`, "iu")

    return {
        versePool,
        verseToIdMap,
        referenceIndex,
        vocabPool,
        vocabToIdMap,
        wordIdf,
        wordPostingsOffsets,
        wordPostings,
        verseTokensOffsets,
        verseTokens,
        bookNames,
        refRegex,
        totalVerses
    }
}
