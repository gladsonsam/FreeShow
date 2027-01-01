import { describe, expect, it } from "vitest"
import type { BibleCacheData } from "./BibleCacheManager"
import { buildBibleCache } from "./buildBibleCache"
import { BibleSearchDetector, ReferenceDetector } from "./BibleSearchDetector"

function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/['’`\-_]/g, " ")
        .replace(/[^\p{L}\p{N}\s]/gu, "")
        .split(/\s+/)
        .filter((w) => w.length > 1)
}

/**
 * Builds a minimal BibleCacheData with realistic corpus-scale IDF values
 * (simulating a ~31,102-verse Bible) for deterministic unit testing.
 */
function buildMockCache(verses: Array<{ book: string; chapter: number; verse: number; text: string }>, customDocFreq: Record<string, number> = {}): BibleCacheData {
    const totalVerses = 31102
    const versePool: string[] = []
    const verseToIdMap = new Map<string, number>()
    const referenceIndex = new Map<string, { bookName: string; chapterNumber: number; startVerseId: number; verseCount: number }>()
    const vocabPool: string[] = []
    const vocabToIdMap = new Map<string, number>()
    const tempPostingsMap = new Map<number, number[]>()
    const tempVerseTokens: number[][] = []
    const bookNamesSet = new Set<string>()

    verses.forEach((v, idx) => {
        const ref = `${v.book} ${v.chapter}:${v.verse}`
        versePool.push(ref)
        verseToIdMap.set(ref.toLowerCase(), idx)
        bookNamesSet.add(v.book)

        const refKey = `${v.book.toLowerCase()} ${v.chapter}`
        const existing = referenceIndex.get(refKey)
        if (!existing) {
            referenceIndex.set(refKey, { bookName: v.book, chapterNumber: v.chapter, startVerseId: idx, verseCount: 1 })
        } else {
            existing.verseCount++
        }

        const tokens = tokenize(v.text)
        const tokenIds: number[] = []
        const uniqueIds = new Set<number>()

        for (const word of tokens) {
            let wordId = vocabToIdMap.get(word)
            if (wordId === undefined) {
                wordId = vocabPool.length
                vocabToIdMap.set(word, wordId)
                vocabPool.push(word)
            }
            tokenIds.push(wordId)
            uniqueIds.add(wordId)
        }

        tempVerseTokens.push(tokenIds)
        for (const wordId of uniqueIds) {
            const list = tempPostingsMap.get(wordId) || []
            list.push(idx)
            tempPostingsMap.set(wordId, list)
        }
    })

    const vocabSize = vocabPool.length
    const wordIdf = new Float32Array(vocabSize)
    const wordPostingsOffsets = new Uint32Array(vocabSize + 1)
    let totalPostings = 0

    for (let wordId = 0; wordId < vocabSize; wordId++) {
        const word = vocabPool[wordId]
        const list = tempPostingsMap.get(wordId) || []
        wordPostingsOffsets[wordId] = totalPostings
        totalPostings += list.length

        const docFreq = customDocFreq[word] ?? 50
        wordIdf[wordId] = Math.log((totalVerses + 1) / (docFreq + 1))
    }
    wordPostingsOffsets[vocabSize] = totalPostings

    const wordPostings = new Uint32Array(totalPostings)
    for (let wordId = 0; wordId < vocabSize; wordId++) {
        const list = tempPostingsMap.get(wordId) || []
        const offset = wordPostingsOffsets[wordId]
        for (let i = 0; i < list.length; i++) {
            wordPostings[offset + i] = list[i]
        }
    }

    const verseTokensOffsets = new Uint32Array(verses.length + 1)
    let totalTokens = 0
    for (let i = 0; i < verses.length; i++) {
        verseTokensOffsets[i] = totalTokens
        totalTokens += tempVerseTokens[i].length
    }
    verseTokensOffsets[verses.length] = totalTokens

    const verseTokens = new Uint32Array(totalTokens)
    for (let i = 0; i < verses.length; i++) {
        const offset = verseTokensOffsets[i]
        for (let j = 0; j < tempVerseTokens[i].length; j++) {
            verseTokens[offset + j] = tempVerseTokens[i][j]
        }
    }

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
        bookNames: Array.from(bookNamesSet),
        refRegex: null,
        totalVerses
    }
}

const commonDocFreqs: Record<string, number> = {
    the: 25000,
    and: 24000,
    of: 20000,
    to: 15000,
    in: 14000,
    you: 6000,
    for: 9000,
    god: 4000,
    lord: 6500,
    is: 6500,
    my: 4000,
    are: 2500,
    so: 2500,
    how: 500,
    beginning: 100,
    created: 40,
    heavens: 150,
    earth: 900,
    loved: 120,
    world: 200,
    shepherd: 45,
    serpents: 15,
    brood: 10,
    vipers: 10,
    escape: 50,
    being: 200,
    sentenced: 5,
    hell: 30
}

describe("BibleSearchDetector content matching", () => {
    const cache = buildMockCache(
        [
            { book: "Matthew", chapter: 23, verse: 33, text: "You serpents, you brood of vipers, how are you to escape being sentenced to hell?" },
            { book: "Genesis", chapter: 1, verse: 1, text: "In the beginning, God created the heavens and the earth." },
            { book: "John", chapter: 1, verse: 1, text: "In the beginning was the Word, and the Word was with God, and the Word was God." },
            { book: "John", chapter: 3, verse: 16, text: "For God so loved the world, that he gave his only Son, that whoever believes in him should not perish but have eternal life." },
            { book: "Psalms", chapter: 23, verse: 1, text: "The Lord is my shepherd; I shall not want." }
        ],
        commonDocFreqs
    )
    const detector = new BibleSearchDetector(cache)

    it('does not match "Please take your seats before we begin" to any verse', async () => {
        const result = await detector.findContentMatch("Please take your seats before we begin")
        expect(result).toBeNull()
    })

    it('does not match "We are going to start in a minute" to any verse', async () => {
        const result = await detector.findContentMatch("We are going to start in a minute")
        expect(result).toBeNull()
    })

    it('matches "In the beginning God" to Genesis 1:1', async () => {
        const result = await detector.findContentMatch("In the beginning God")
        expect(result?.content).toBe("Genesis 1:1")
        expect(result?.confidence).toBeGreaterThanOrEqual(80)
    })

    it("matches Genesis 1:1 with high confidence", async () => {
        const result = await detector.findContentMatch("In the beginning God created the heavens and the earth")
        expect(result?.content).toBe("Genesis 1:1")
        expect(result?.confidence).toBeGreaterThanOrEqual(90)
    })

    it("matches John 3:16 from a distinctive phrase", async () => {
        const result = await detector.findContentMatch("For God so loved the world")
        expect(result?.content).toBe("John 3:16")
        expect(result?.confidence).toBeGreaterThanOrEqual(80)
    })

    it("matches Psalms 23:1 from a short distinctive quote", async () => {
        const result = await detector.findContentMatch("The Lord is my shepherd")
        expect(result?.content).toBe("Psalms 23:1")
        expect(result?.confidence).toBeGreaterThanOrEqual(80)
    })
})

describe("spoken references", () => {
    const verses = Array.from({ length: 30 }, (_, i) => ({ number: i + 1, text: "Now it came about" }))
    const books: any = ["Psalm", "Isaiah", "Luke", "Romans", "Revelation"].map((name) => ({ name, chapters: Array.from({ length: name === "Psalm" ? 107 : 12 }, (_, i) => ({ number: i + 1, verses })) }))
    const find = async (text: string, passage = "") => new ReferenceDetector(await buildBibleCache({ books })).findReference(text, passage)?.content

    it("does not take other words for numbers", async () => {
        expect(await find("I end up in these um psalms, but")).toBeUndefined()
        expect(await find("the Psalms to us are for every one", "Romans 2:1")).toBeUndefined()
        expect(await find("three of them came for the two", "Romans 2:1")).toBeUndefined()
    })
    it("knows a book by its possessive", async () => {
        expect(await find("I mean Isaiah's chapter 2")).toBe("Isaiah 2:1")
        expect(await find("in Luke’s, chapter 4 verse 3")).toBe("Luke 4:3")
        expect(await find("Luke's 3 brothers")).toBeUndefined()
    })
    it("uses the verse that was said last", async () => {
        expect(await find("Romans 12 verse 2, and then verse 9")).toBe("Romans 12:9")
        expect(await find("verse 9", "Romans 12:2-4")).toBe("Romans 12:9")
        expect(await find("chapter 5, verse 3", "Romans 12:2")).toBe("Romans 5:3")
        expect(await find("chapter 50, verse 3", "Romans 12:2")).toBeUndefined()
        expect(await find("Romans 12 was two.")).toBe("Romans 12:2")
    })
    it("knows a verse by its number alone when it is read or quoted", async () => {
        expect(await find("so chapter one and twenty eight is saying", "Romans 1:1")).toBe("Romans 1:28")
        expect(await find("you can read from 25 to 30 then", "Romans 1:20")).toBe("Romans 1:25-30")
        expect(await find("and 23 and 24", "Romans 4:1")).toBe("Romans 4:23-24")
        expect(await find("read Romans 1, chapter 1, 2 to 6")).toBe("Romans 1:2-6")
        expect(await find("Psalm 12 says", "Romans 1:1")).toBe("Psalm 12:1")
        expect(await find("one says this and two says that", "Romans 1:1")).toBeUndefined()
    })
    it("knows other names and loosely said references", async () => {
        expect(await find("Lucas chapter 9 verse 16")).toBe("Luke 9:16")
        expect(await find("Asia, chapter 5, verse 5", "Romans 1:1")).toBe("Isaiah 5:5")
        expect(await find("in Asia 5 of them")).toBeUndefined()
        expect(await find("Romans of uh six verse 14")).toBe("Romans 6:14")
        expect(await find("Psalms one zero seven twenty and so on")).toBe("Psalm 107:20")
        expect(await find("go to the next one. Romans 1:13")).toBe("Romans 1:13")
        expect(await find("Psalm 103")).toBe("Psalm 103:1")
        expect(await find("the same chapter 9 verse 16", "Romans 9:1")).toBe("Romans 9:16")
    })
})
