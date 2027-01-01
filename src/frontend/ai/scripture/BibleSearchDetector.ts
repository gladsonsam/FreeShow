import type { MatchResult } from "../../../types/ai/Ai"
import { bookKey, escapePattern, LETTER, plainText, WORD_END, WORD_START } from "../text/words"
import type { BibleCacheData, BibleReferenceData } from "./BibleCacheManager"
import { tokenizeText } from "./buildBibleCache"
import { normalizeMishearings, normalizeMisheardVerse } from "./mishearings"
import { normalizeNumbers } from "./numbers"
import { CHAPTER_PATTERN, normalizeBookName, RANGE_PATTERN, VERSE_PATTERN } from "./referenceDictionary"
import { normalizeReferences, normalizeVerseCues } from "./references"
import { SpokenReferenceFinder } from "./spokenReference"

const MAX_BONUS = 1.6 * 1.25 // exact phrase, in the verse on screen

const MIN_VARIETY = 0.55 // different words, of the last ones said

// Reading on in the passage at hand
const READING_WORDS = 7
const READING_GAP = 1.5 // a word misheard, left out or translated differently
const READING_MIN_WORDS = 3
const EXPECTED_WEIGHT = 7 // the verse at hand and the next one
const UNEXPECTED_WEIGHT = 14 // others in the chapter
const EXPECTED_BONUS = 1.2 // of two that sound the same

type Found = MatchResult & { end: number }
/** The same in every Bible, whatever it calls its books. */
export type Passage = {
    book: number
    chapter: number
    verse: number
    lastVerse: number
}
/** @property left words of the verse still to come */
export type Reading = { verse: number; weight: number; left: number }

/** Finds what is said by its reference. Quick enough to do at every word, unlike looking for a quote. */
export class ReferenceDetector<T extends BibleReferenceData = BibleReferenceData> {
    constructor(protected cacheData: T) {}

    /** @param passage the one shown or spoken of last, which "verse 4" belongs to */
    public findReference(transcript: string, passage = ""): MatchResult | null {
        if (!this.spoken.isLatin) return this.findSpokenReference(transcript, passage)
        transcript = plainText(transcript)
        const { bookNames } = this.cacheData
        const texts = [...new Set([normalizeMishearings(transcript), transcript])].map((text) => normalizeReferences(normalizeVerseCues(normalizeMisheardVerse(normalizeNumbers(text, bookNames)), bookNames), this.cacheData))
        for (const text of texts) {
            const reference = this.findReferenceMatch(text)
            const verse = this.findStandaloneVerseMatch(text, passage)
            const match = reference && verse ? (verse.end > reference.end ? verse : reference) : reference || verse
            if (match) return { type: match.type, content: match.content, confidence: match.confidence }
        }
        return null
    }

    private finder: SpokenReferenceFinder | null = null
    private get spoken() {
        return (this.finder ||= new SpokenReferenceFinder(this.cacheData))
    }
    /** Without knowing the words of the language: a book and two numbers. */
    public findSpokenReference(transcript: string, passage = ""): MatchResult | null {
        const current = this.findPassage(passage)?.chapter
        const found = this.spoken.find(transcript, current && { book: current.bookName, chapter: current.chapterNumber })
        const chapter = found && this.cacheData.referenceIndex.get(`${found.book} ${found.chapter}`)
        if (!found || !chapter) return null
        const range = found.lastVerse ? `-${found.lastVerse}` : ""
        return {
            type: "scripture",
            content: `${chapter.bookName} ${found.chapter}:${found.verse || 1}${range}`,
            confidence: found.verse ? 90 : 75
        }
    }

    public getPassage(reference: string): Passage | null {
        const passage = this.findPassage(reference)
        const book = passage?.chapter.bookNumber
        return passage && book
            ? {
                  book,
                  chapter: passage.chapter.chapterNumber,
                  verse: passage.first,
                  lastVerse: passage.last
              }
            : null
    }
    public countKnownWords(text: string): number {
        return tokenizeText(text).filter((word) => this.cacheData.vocabToIdMap.has(word)).length
    }
    private chapters: Map<string, { bookName: string; verseCount: number }> | null = null
    public getReference({ book, chapter, verse, lastVerse }: Passage): string | null {
        this.chapters ||= new Map([...this.cacheData.referenceIndex.values()].map((data) => [`${data.bookNumber} ${data.chapterNumber}`, data]))
        const data = this.chapters.get(`${book} ${chapter}`)
        if (!data || verse > data.verseCount) return null
        return `${data.bookName} ${chapter}:${verse}${lastVerse > verse ? `-${Math.min(lastVerse, data.verseCount)}` : ""}`
    }

    /** Whether a reference is being said, so that the rest of it is worth waiting for. */
    public isReferenceBegun(transcript: string): boolean {
        this.begun ||= new RegExp(`${WORD_START}(?:${this.cacheData.bookNames.map((name) => escapePattern(bookKey(name).replace(/^\d+\s+/, ""))).join("|")}|${CHAPTER_PATTERN}|${VERSE_PATTERN})(?!${LETTER})[^\\p{L}]*(?:[\\p{L}\\p{M}\\d]+[^\\p{L}\\p{M}\\d]*){0,4}$`, "iu")
        const lastWords = transcript.split(/\s+/).slice(-8).join(" ")
        return this.begun.test(normalizeReferences(plainText(lastWords), this.cacheData))
    }
    private begun: RegExp | null = null

    /** Whether one passage lies within another, which may name the book differently. */
    public isWithin(reference: string, passage: string): boolean {
        const [part, whole] = [this.findPassage(reference), this.findPassage(passage)]
        return !!part && !!whole && part.chapter === whole.chapter && part.first >= whole.first && part.last <= whole.last
    }

    public isSameChapter(reference: string, other: string): boolean {
        const passage = this.findPassage(reference)
        return !!passage && passage.chapter === this.findPassage(other)?.chapter
    }

    private passages = new Map<string, ReturnType<typeof this.readPassage>>()
    protected findPassage(reference: string) {
        let passage = this.passages.get(reference)
        if (passage === undefined) {
            passage = this.readPassage(reference)
            if (this.passages.size > 100) this.passages.clear()
            this.passages.set(reference, passage)
        }
        return passage
    }
    private readPassage(reference: string) {
        const match = this.findReferenceMatch(this.spoken.isLatin ? normalizeReferences(plainText(reference), this.cacheData) : bookKey(reference))
        const parsed = match && this.parseReference(match.content)
        const chapter = parsed && this.cacheData.referenceIndex.get(`${bookKey(parsed.book)} ${parsed.chapter}`)
        return chapter
            ? {
                  chapter,
                  first: Number(match.content.match(/:(\d+)/)![1]),
                  last: parsed.verse
              }
            : null
    }

    /** The verse of the passage's chapter that is being read out. */
    public findReading(transcript: string, passage: string): Reading | null {
        const current = this.findPassage(passage)
        if (!current) return null

        const { vocabToIdMap, wordIdf, verseTokens, verseTokensOffsets } = this.cacheData
        const said = tokenizeText(transcript)
            .slice(-READING_WORDS)
            .map((word) => vocabToIdMap.get(word) ?? -1)

        // Weight of the words in common, in the same order, up to one of the last two said.
        type Common = { weight: number; words: number; left: number }
        const none: Common = { weight: 0, words: 0, left: 0 }
        const gap = ({ weight, words, left }: Common) => (weight > READING_GAP ? { weight: weight - READING_GAP, words, left } : none)
        const compare = (verseId: number) => {
            const end = verseTokensOffsets[verseId + 1]
            let above = said.map(() => none)
            let best = none
            for (let i = verseTokensOffsets[verseId]; i < end; i++) {
                const row: Common[] = []
                said.forEach((word, j) => {
                    const before = above[j - 1] || none
                    const options = [gap(above[j]), gap(row[j - 1] || none)]
                    if (word === verseTokens[i]) options.push({ weight: before.weight + wordIdf[word], words: before.words + 1, left: end - 1 - i })
                    row[j] = options.reduce((a, b) => (b.weight > a.weight ? b : a))
                    if (word === verseTokens[i] && j >= said.length - 2 && row[j].weight >= best.weight) best = row[j]
                })
                above = row
            }
            return best
        }

        // Few verses share enough words to be worth comparing.
        const saidWords = new Set(said)
        const mostInCommon = (verseId: number) => {
            let weight = 0
            for (let i = verseTokensOffsets[verseId]; i < verseTokensOffsets[verseId + 1]; i++) if (saidWords.has(verseTokens[i])) weight += wordIdf[verseTokens[i]]
            return weight
        }

        const { chapter, first, last } = current
        let verse = 0
        let read = none
        for (let number = 1; number <= chapter.verseCount; number++) {
            const verseId = chapter.startVerseId + number - 1
            const isExpected = number >= first && number <= last + 1
            const enough = isExpected ? EXPECTED_WEIGHT : UNEXPECTED_WEIGHT
            if (mostInCommon(verseId) < enough) continue
            const common = compare(verseId)
            if (common.words < READING_MIN_WORDS || common.weight < enough) continue
            const weight = common.weight * (isExpected ? EXPECTED_BONUS : 1)
            if (weight <= read.weight) continue
            verse = number
            read = { ...common, weight }
        }
        return verse ? { verse, weight: read.weight, left: read.left } : null
    }

    /** Another verse of the passage's chapter. */
    public getVerse(passage: string, verse: number): MatchResult | null {
        const current = this.findPassage(passage)
        if (!current || verse > current.chapter.verseCount) return null
        return { type: "scripture", content: `${current.chapter.bookName} ${current.chapter.chapterNumber}:${verse}`, confidence: verse === current.last + 1 ? 85 : 80, scriptureMatchType: "content" }
    }

    public getNextVerse(passage: string): MatchResult | null {
        const current = this.findPassage(passage)
        return current && this.getVerse(passage, current.last + 1)
    }

    public isLastVerse(verse: number, passage: string): boolean {
        return this.findPassage(passage)?.last === verse
    }

    public findReferenceMatch(cleanInput: string): Found | null {
        if (!this.cacheData.refRegex) return null

        const globalRegex = new RegExp(this.cacheData.refRegex.source, "giu")
        const matches = Array.from(cleanInput.matchAll(globalRegex))
        if (matches.length === 0) return null

        for (let i = matches.length - 1; i >= 0; i--) {
            const refMatch = matches[i]
            const matchIndex = refMatch.index ?? 0
            const matchLength = refMatch[0].length

            if (cleanInput.length - (matchIndex + matchLength) > 120) continue

            const matchedBookName = normalizeBookName(refMatch[1])

            const chapterNum = parseInt(refMatch[2], 10)
            const startVerseNum = refMatch[3] ? parseInt(refMatch[3], 10) : undefined
            const endVerseNum = refMatch[4] ? parseInt(refMatch[4], 10) : undefined

            const refKey = `${bookKey(matchedBookName)} ${chapterNum}`
            const chapterData = this.cacheData.referenceIndex.get(refKey)
            if (!chapterData) continue

            if (!startVerseNum) {
                if (chapterData.verseCount < 1) continue
                return {
                    type: "scripture",
                    content: `${chapterData.bookName} ${chapterData.chapterNumber}:1`,
                    confidence: 75,
                    end: matchIndex + matchLength
                }
            }

            if (startVerseNum < 1 || startVerseNum > chapterData.verseCount) continue

            let referenceContent = `${chapterData.bookName} ${chapterData.chapterNumber}:${startVerseNum}`
            if (endVerseNum && endVerseNum > startVerseNum) {
                referenceContent += `-${endVerseNum}`
            }

            return {
                type: "scripture",
                content: referenceContent,
                confidence: 98,
                end: matchIndex + matchLength
            }
        }

        return null
    }

    public findStandaloneVerseMatch(cleanInput: string, currentlyOutputted?: string | null): Found | null {
        const verseRegex = new RegExp(`${WORD_START}(?:${VERSE_PATTERN})\\s*(\\d+)(?:\\s*(?:[-–—]|${RANGE_PATTERN})\\s*(\\d+))?${WORD_END}`, "giu")
        const matches = Array.from(cleanInput.matchAll(verseRegex))
        if (matches.length === 0) return null

        for (let i = matches.length - 1; i >= 0; i--) {
            const match = matches[i]
            const matchIndex = match.index ?? 0
            const matchLength = match[0].length

            if (cleanInput.length - (matchIndex + matchLength) > 80) continue

            const startVerseNum = parseInt(match[1], 10)
            const endVerseNum = match[2] ? parseInt(match[2], 10) : undefined

            const priorText = cleanInput.slice(0, matchIndex)
            const inlineRef = this.findReferenceMatch(priorText)
            const current = this.findPassage(inlineRef?.content || currentlyOutputted || "")
            if (!current) continue

            // "chapter 5, verse 2", of the same book
            const saidChapter = priorText.match(new RegExp(`(?:${CHAPTER_PATTERN})\\s*(\\d+)[\\s,.]*$`, "iu"))?.[1]
            const chapterData = saidChapter ? this.cacheData.referenceIndex.get(`${bookKey(current.chapter.bookName)} ${saidChapter}`) : current.chapter
            if (!chapterData) continue
            if (startVerseNum < 1 || startVerseNum > chapterData.verseCount) continue

            let referenceContent = `${chapterData.bookName} ${chapterData.chapterNumber}:${startVerseNum}`
            if (endVerseNum && endVerseNum > startVerseNum) {
                referenceContent += `-${endVerseNum}`
            }

            const isSequential = chapterData === current.chapter && startVerseNum === current.last + 1

            return {
                type: "scripture",
                content: referenceContent,
                confidence: isSequential ? 85 : 80,
                end: matchIndex + matchLength
            }
        }

        return null
    }

    protected parseReference(refStr: string): { book: string; chapter: number; verse: number } | null {
        if (!refStr) return null
        const match = refStr.match(/^(.+?)\s+(\d+):(\d+)(?:-(\d+))?$/u)
        if (!match) return null
        return {
            book: match[1].trim(),
            chapter: parseInt(match[2], 10),
            verse: match[4] ? parseInt(match[4], 10) : parseInt(match[3], 10)
        }
    }
}

export class BibleSearchDetector extends ReferenceDetector<BibleCacheData> {
    // share of the verse's word weight that the spoken words account for
    private verseCoverage(verseId: number, queryWords: Set<number>): number {
        let total = 0
        let covered = 0
        for (let i = this.cacheData.verseTokensOffsets[verseId]; i < this.cacheData.verseTokensOffsets[verseId + 1]; i++) {
            const wordId = this.cacheData.verseTokens[i]
            const idf = this.cacheData.wordIdf[wordId]
            if (idf <= 0.3) continue
            total += idf
            if (queryWords.has(wordId)) covered += idf
        }
        return total ? covered / total : 0
    }

    // Calculates sequential phrase / n-gram match between input tokens and verse tokens
    private computePhraseMatch(verseId: number, queryWordIds: number[], queryPositions: Map<number, number[]>): { bonus: number; maxRun: number; matchingBigrams: number } {
        if (queryWordIds.length < 2) return { bonus: 1.0, maxRun: queryWordIds.length, matchingBigrams: 0 }

        const start = this.cacheData.verseTokensOffsets[verseId]
        const end = this.cacheData.verseTokensOffsets[verseId + 1]
        const verseLen = end - start
        if (verseLen === 0) return { bonus: 1.0, maxRun: 0, matchingBigrams: 0 }

        const qLen = queryWordIds.length

        // Find the longest contiguous matching sub-sequence of query tokens within the verse
        let maxRun = 0
        const matchedPairs = new Set<number>()
        for (let i = start; i < end; i++) {
            for (const j of queryPositions.get(this.cacheData.verseTokens[i]) || []) {
                let run = 1
                while (i + run < end && j + run < qLen && this.cacheData.verseTokens[i + run] === queryWordIds[j + run]) {
                    run++
                }
                if (run > maxRun) maxRun = run
                if (run > 1) matchedPairs.add(j)
            }
        }

        // Adjacent word pairs of the query that are also adjacent in the verse
        const totalBigrams = qLen - 1
        const matchingBigrams = matchedPairs.size

        // Exact full phrase match
        if (maxRun === qLen) return { bonus: 1.6, maxRun, matchingBigrams }

        // Substantial contiguous phrase match (e.g. 3+ contiguous words matching)
        if (maxRun >= 3) {
            const runRatio = maxRun / qLen
            return { bonus: 1.2 + runRatio * 0.3, maxRun, matchingBigrams }
        }

        if (matchingBigrams > 0) {
            const bigramRatio = matchingBigrams / totalBigrams
            return { bonus: 1.0 + bigramRatio * 0.4, maxRun, matchingBigrams }
        }

        // For short queries (<= 5 tokens) where words are scattered with 0 adjacent bigrams, apply a penalty
        if (qLen >= 3 && qLen <= 5) return { bonus: 0.65, maxRun, matchingBigrams }

        return { bonus: 1.0, maxRun, matchingBigrams }
    }

    private getUpcomingVerseMap(currentRefStr: string, maxLookahead: number = 3): Map<number, number> {
        const upcoming = new Map<number, number>()
        const parsed = this.parseReference(currentRefStr)
        if (!parsed) return upcoming

        let currentBook = parsed.book
        let currentChap = parsed.chapter
        let currentVerse = parsed.verse

        for (let dist = 1; dist <= maxLookahead; dist++) {
            const nextVerseNum = currentVerse + 1
            const refKey = `${bookKey(currentBook)} ${currentChap}`
            const chapterData = this.cacheData.referenceIndex.get(refKey)

            if (chapterData && nextVerseNum <= chapterData.verseCount) {
                const verseId = chapterData.startVerseId + (nextVerseNum - 1)
                upcoming.set(verseId, dist)
                currentVerse = nextVerseNum
            } else {
                const nextChapKey = `${bookKey(currentBook)} ${currentChap + 1}`
                const nextChapData = this.cacheData.referenceIndex.get(nextChapKey)
                if (nextChapData && nextChapData.verseCount >= 1) {
                    const verseId = nextChapData.startVerseId
                    upcoming.set(verseId, dist)
                    currentChap++
                    currentVerse = 1
                } else {
                    break
                }
            }
        }

        return upcoming
    }

    public async findContentMatch(cleanInput: string, currentlyOutputted?: string | null, isCancelled?: () => boolean): Promise<MatchResult | null> {
        const parsedCurrent = this.parseReference(currentlyOutputted || "")
        const upcomingVerseMap = this.getUpcomingVerseMap(currentlyOutputted || "", 3)

        const allTokens = tokenizeText(cleanInput)
        if (allTokens.length < 4) return null

        // "Praise the Lord, praise the Lord, amen, amen" is praise and not a quote
        const lately = allTokens.slice(-20)
        if (lately.length >= 8 && new Set(lately).size < lately.length * MIN_VARIETY) return null

        const windowSizes = [20, 60, 80, 120]
        let bestResult: { match: MatchResult | null; hasAnyCandidates: boolean; isAmbiguous: boolean } | null = null

        for (let i = 0; i < windowSizes.length; i++) {
            if (isCancelled?.()) return null

            if (i > 0) {
                await new Promise((resolve) => setTimeout(resolve, 0))
                if (isCancelled?.()) return null
            }

            const size = windowSizes[i]
            const evalResult = this.evaluateContentMatch(allTokens, size, parsedCurrent, upcomingVerseMap, currentlyOutputted)

            if (!evalResult.hasAnyCandidates) break

            if (evalResult.match) {
                if (evalResult.match.confidence >= 80 && !evalResult.isAmbiguous) {
                    return evalResult.match
                }
                if (!bestResult || !bestResult.match || evalResult.match.confidence > bestResult.match.confidence) {
                    bestResult = evalResult
                }
            } else if (!bestResult) {
                bestResult = evalResult
            }
        }

        return bestResult?.match || null
    }

    private evaluateContentMatch(allTokens: string[], windowSize: number, parsedCurrent: { book: string; chapter: number; verse: number } | null, upcomingVerseMap: Map<number, number>, currentlyOutputted?: string | null): { match: MatchResult | null; hasAnyCandidates: boolean; isAmbiguous: boolean } {
        const inputTokens = allTokens.slice(-windowSize)
        const tokenThreshold = 0.3
        const totalTokensCount = inputTokens.length

        const highValueTokensWithWeight: Array<{ wordId: number; weightedIdf: number }> = []

        // Saying a word again is not more evidence for a verse, so only its last use counts.
        const lastIndex = new Map(inputTokens.map((token, index) => [token, index]))

        for (let index = 0; index < inputTokens.length; index++) {
            const token = inputTokens[index]
            if (lastIndex.get(token) !== index) continue
            const wordId = this.cacheData.vocabToIdMap.get(token)
            if (wordId === undefined) continue

            const idf = this.cacheData.wordIdf[wordId]
            if (idf <= tokenThreshold) continue

            const distanceFromEnd = totalTokensCount - 1 - index
            const decayWeight = Math.pow(0.98, distanceFromEnd)
            highValueTokensWithWeight.push({ wordId, weightedIdf: idf * decayWeight })
        }

        if (highValueTokensWithWeight.length < 2) {
            return { match: null, hasAnyCandidates: false, isAmbiguous: false }
        }

        const candidateScores = new Map<number, number>()
        const candidateMatchedIdfSum = new Map<number, number>()
        const candidateMatchedCount = new Map<number, number>()

        for (const item of highValueTokensWithWeight) {
            const startOffset = this.cacheData.wordPostingsOffsets[item.wordId]
            const endOffset = this.cacheData.wordPostingsOffsets[item.wordId + 1]

            for (let offset = startOffset; offset < endOffset; offset++) {
                const verseId = this.cacheData.wordPostings[offset]
                const prevScore = candidateScores.get(verseId) || 0
                const prevMatchedIdf = candidateMatchedIdfSum.get(verseId) || 0
                const prevCount = candidateMatchedCount.get(verseId) || 0

                candidateScores.set(verseId, prevScore + item.weightedIdf)
                candidateMatchedIdfSum.set(verseId, prevMatchedIdf + item.weightedIdf)
                candidateMatchedCount.set(verseId, prevCount + 1)
            }
        }

        if (candidateScores.size === 0) {
            return { match: null, hasAnyCandidates: false, isAmbiguous: false }
        }

        const oovIdf = Math.min(5.0, Math.log(this.cacheData.totalVerses + 1) * 0.5)
        const recentHighValueIdfSum = inputTokens.reduce((sum, token, index) => {
            if (lastIndex.get(token) !== index) return sum
            const wordId = this.cacheData.vocabToIdMap.get(token)
            const idf = wordId === undefined ? oovIdf : this.cacheData.wordIdf[wordId]
            if (idf <= tokenThreshold) return sum
            const distanceFromEnd = totalTokensCount - 1 - index
            return sum + idf * Math.pow(0.98, distanceFromEnd)
        }, 0)

        const evaluatedCandidates: Array<{
            verseId: number
            ref: string
            finalScore: number
            isCurrent: boolean
            upcomingDistance: number | null
        }> = []

        const currentVerseId = currentlyOutputted ? this.cacheData.verseToIdMap.get(currentlyOutputted.toLowerCase()) : undefined
        const queryWords = new Set(highValueTokensWithWeight.map((item) => item.wordId))
        const queryWordIds = inputTokens.map((t) => this.cacheData.vocabToIdMap.get(t) ?? -1)
        const queryPositions = new Map<number, number[]>()
        queryWordIds.forEach((wordId, index) => {
            if (!queryPositions.get(wordId)?.push(index)) queryPositions.set(wordId, [index])
        })

        for (const [verseId, accumulatedIdf] of candidateScores.entries()) {
            const matchCount = candidateMatchedCount.get(verseId) || 0

            const isCurrent = currentVerseId === verseId
            const upcomingDist = upcomingVerseMap.get(verseId) ?? null

            let requiredMatches = 2
            if (isCurrent) requiredMatches = 2
            else if (upcomingDist !== null) requiredMatches = 3

            if (matchCount < requiredMatches) continue

            const ref = this.cacheData.versePool[verseId]
            const matchedQueryIdf = candidateMatchedIdfSum.get(verseId) || 1.0
            let scoreRatio = recentHighValueIdfSum > 0 ? matchedQueryIdf / recentHighValueIdfSum : accumulatedIdf / matchedQueryIdf

            scoreRatio = Math.min(scoreRatio, 1.0)

            // Most verses share a few common words. Skip those that cannot reach the threshold
            // even with every bonus, before the costly comparison of phrases.
            const isNear = isCurrent || upcomingDist === 1
            if (scoreRatio * MAX_BONUS * Math.min(1, accumulatedIdf / (isNear ? 8 : 10)) < (isNear ? 0.18 : 0.28)) continue

            // Bonus for phrase / consecutive word matches vs scattered words
            const phraseMatch = this.computePhraseMatch(verseId, queryWordIds, queryPositions)
            scoreRatio *= phraseMatch.bonus

            // For short inputs (e.g. 4 tokens like "In the beginning God"), require consecutive phrase match (at least 3 contiguous tokens or exact match)
            if (allTokens.length <= 4 && phraseMatch.maxRun < 3 && !isCurrent) continue

            // Require sufficient information content (total matched IDF) so a few common words don't get inflated to high confidence
            const isExactPhrase = phraseMatch.maxRun === queryWordIds.length
            const minIdfForFullConfidence = isCurrent || upcomingDist === 1 ? 8 : isExactPhrase ? 10 : 16
            scoreRatio *= Math.min(1, accumulatedIdf / minIdfForFullConfidence)

            // a handful of common words can match a long verse completely; the match is worth what it covers of the verse
            const coverageTarget = Math.min(0.35, Math.max(0.18, queryWords.size * 0.04))
            scoreRatio *= Math.min(1, this.verseCoverage(verseId, queryWords) / coverageTarget)
            const candidateParsed = this.parseReference(ref)

            if (isCurrent) {
                scoreRatio *= 1.25
            } else if (upcomingDist === 1) {
                scoreRatio *= 1.15
            } else if (upcomingDist === 2) {
                scoreRatio *= 0.75
            } else if (upcomingDist === 3) {
                scoreRatio *= 0.5
            } else if (parsedCurrent && candidateParsed) {
                if (candidateParsed.book.toLowerCase() === parsedCurrent.book.toLowerCase() && candidateParsed.chapter === parsedCurrent.chapter) {
                    if (candidateParsed.verse < parsedCurrent.verse) {
                        scoreRatio *= 0.2
                    } else {
                        const verseDistance = candidateParsed.verse - parsedCurrent.verse
                        scoreRatio *= Math.pow(0.4, verseDistance - 1)
                    }
                } else {
                    scoreRatio *= 0.5
                }
            }

            const threshold = isCurrent || upcomingDist === 1 ? 0.18 : 0.28
            if (scoreRatio >= threshold) {
                evaluatedCandidates.push({
                    verseId,
                    ref,
                    finalScore: scoreRatio,
                    isCurrent,
                    upcomingDistance: upcomingDist
                })
            }
        }

        if (evaluatedCandidates.length === 0) {
            return { match: null, hasAnyCandidates: true, isAmbiguous: false }
        }

        evaluatedCandidates.sort((a, b) => b.finalScore - a.finalScore)
        const topMatch = evaluatedCandidates[0]

        let isAmbiguous = false
        let ambiguityPenalty = 1.0
        let uniquenessMultiplier = 1.0

        if (evaluatedCandidates.length > 1) {
            const secondMatch = evaluatedCandidates[1]
            const relativeRatio = secondMatch.finalScore / (topMatch.finalScore || 1)

            if (relativeRatio > 0.75 && !topMatch.isCurrent && topMatch.upcomingDistance !== 1) {
                const topParsed = this.parseReference(topMatch.ref)
                const secondParsed = this.parseReference(secondMatch.ref)

                if (topParsed?.book.toLowerCase() !== secondParsed?.book.toLowerCase() || topParsed?.chapter !== secondParsed?.chapter) {
                    isAmbiguous = true
                    ambiguityPenalty = 1 - (relativeRatio - 0.75)
                }
            } else if (relativeRatio < 0.45) {
                // Dominant winner over the next candidate
                uniquenessMultiplier = 1.25
            } else if (relativeRatio < 0.6) {
                uniquenessMultiplier = 1.15
            }
        } else {
            // Only one candidate in the entire Bible matched
            uniquenessMultiplier = 1.4
        }

        let baseConfidence = topMatch.finalScore * 100 * ambiguityPenalty * uniquenessMultiplier

        // If a candidate uniquely stands out with high score and minimal ambiguity, ensure high confidence so it can suggest/autoplay
        if (!isAmbiguous && uniquenessMultiplier > 1.0 && topMatch.finalScore >= 0.65) {
            baseConfidence = Math.max(baseConfidence, 80)
        }

        const confidence = Math.min(Math.max(Math.round(baseConfidence), 51), 98)

        if (confidence < 70) {
            return { match: null, hasAnyCandidates: true, isAmbiguous }
        }

        return {
            match: { type: "scripture", content: topMatch.ref, confidence, scriptureMatchType: "content" },
            hasAnyCandidates: true,
            isAmbiguous
        }
    }

    /** @param passage the one shown or spoken of last, where the next quote is likely from */
    public async findQuote(transcript: string, passage = "", isCancelled?: () => boolean): Promise<MatchResult | null> {
        const current = this.findPassage(passage) // another Bible may name the book differently
        passage = current ? `${current.chapter.bookName} ${current.chapter.chapterNumber}:${current.last}` : ""

        // 1. Run active-context and fresh-context evaluations simultaneously
        const mishearingsCorrected = normalizeMishearings(transcript)
        const hasMishearings = mishearingsCorrected !== transcript.toLowerCase()
        const activeRawPromise = this.findContentMatch(transcript, passage, isCancelled)
        const activeMishearingPromise = hasMishearings ? this.findContentMatch(mishearingsCorrected, passage, isCancelled) : activeRawPromise

        const freshRawPromise = passage ? this.findContentMatch(transcript, null, isCancelled) : Promise.resolve(null)
        const freshMishearingPromise = passage && hasMishearings ? this.findContentMatch(mishearingsCorrected, null, isCancelled) : freshRawPromise

        const [activeRaw, activeMishearing, freshRaw, freshMishearing] = await Promise.all([activeRawPromise, activeMishearingPromise, freshRawPromise, freshMishearingPromise])

        if (isCancelled?.()) return null

        const activeMatch = activeRaw && activeMishearing ? (activeRaw.confidence >= activeMishearing.confidence ? activeRaw : activeMishearing) : activeRaw || activeMishearing

        const freshMatch = freshRaw && freshMishearing ? (freshRaw.confidence >= freshMishearing.confidence ? freshRaw : freshMishearing) : freshRaw || freshMishearing

        let bestContentMatch: MatchResult | null = null

        // 2. Immediate Switch Logic: Prefer fresh context match if active context is absent or weak
        if (freshMatch && (!activeMatch || freshMatch.confidence > activeMatch.confidence + 5)) {
            bestContentMatch = freshMatch
        } else {
            bestContentMatch = activeMatch || freshMatch
        }

        return bestContentMatch || null
    }
}
