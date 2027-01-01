import { bookKey, LETTER, WORD_END, WORD_START } from "../text/words"
import type { BibleReferenceData } from "./BibleCacheManager"
import { CHAPTER_PATTERN, FILLER_PATTERN, FROM_PATTERN, JOINER_PATTERN, normalizeBookName, OF_PATTERN, ORDINAL_PREFIX_PATTERN, PSALM_NORMALIZATION_MAP, PSALM_PATTERN, RANGE_PATTERN, READING_PATTERN, SAYING_PATTERN, THE_PATTERN, VERSE_PATTERN } from "./referenceDictionary"

const lastWordsOf = new WeakMap<string[], Set<string>>()
function lastWords(bookNames: string[]): Set<string> {
    let words = lastWordsOf.get(bookNames)
    if (!words) lastWordsOf.set(bookNames, (words = new Set([...bookNames.map((name) => bookKey(name).split(" ").pop()!), ...Object.entries(PSALM_NORMALIZATION_MAP).flatMap((names) => names.map((name) => name.toLowerCase()))])))
    return words
}

const BEFORE_NUMBER = `(?<![\\p{L}\\p{M}\\d:-])(?:(${LETTER}+)([\\s,]+))?`
const CHAPTER_TWICE = new RegExp(`(\\d+)[\\s,]+(?:${CHAPTER_PATTERN})\\s+\\1${WORD_END}`, "giu")
const VERSE_AND_NEXT = new RegExp(`${WORD_START}((?:${VERSE_PATTERN})\\s+)(\\d+)\\s+(?:${JOINER_PATTERN})\\s+(\\d+)${WORD_END}`, "giu")
const NUMBER_AND_NEXT = new RegExp(`${BEFORE_NUMBER}(\\d{2,3})\\s+(?:${JOINER_PATTERN})\\s+(\\d{2,3})${WORD_END}`, "giu")
const NUMBER_SAYS = new RegExp(`${BEFORE_NUMBER}(\\d{2,3})(\\s+(?:\\p{L}{1,3}\\s+)?(?:${SAYING_PATTERN}))(?!${LETTER})`, "giu") // two digits, for "one says" is something else
const READ_FROM = new RegExp(`${WORD_START}((?:${READING_PATTERN})\\s+(?:${FROM_PATTERN})\\s+)(\\d{1,3}(?:-\\d{1,3})?)${WORD_END}`, "giu")
const SPACED_REFERENCE = new RegExp(`(?<![:\\d])${WORD_START}((?:[1-3]\\s+)?${LETTER}+)\\s+(\\d+)[.,\\s]+(\\d+)${WORD_END}(?!\\s*(?:[1-3]\\s+)?${LETTER}+)(?!:)`, "giu")
const JOINED_REFERENCE = new RegExp(`${WORD_START}((?:[1-3]\\s+)?${LETTER}+)\\s+(\\d{3,4})${WORD_END}`, "giu")
const NOT_BARE = new RegExp(`^(?:${CHAPTER_PATTERN}|${VERSE_PATTERN})$`, "iu")

/** Adds the word "verse" where only its number is said, as in "and 28 is saying". Expects digits. */
export function normalizeVerseCues(text: string, bookNames: string[]): string {
    const books = lastWords(bookNames)
    // "Psalm 95 says" and "chapter 12 says" are chapters
    const isBare = (word = "") => !books.has(word.toLowerCase()) && !NOT_BARE.test(word)
    const isNext = (first: string, last: string) => Number(last) === Number(first) + 1

    return text
        .replace(CHAPTER_TWICE, "$1") // "Galatians 1, chapter 1"
        .replace(VERSE_AND_NEXT, (match, verse, first, last) => (isNext(first, last) ? `${verse}${first}-${last}` : match))
        .replace(NUMBER_AND_NEXT, (match, word = "", space = "", first, last) => (isBare(word) && isNext(first, last) ? `${word}${space}verse ${first}-${last}` : match))
        .replace(NUMBER_SAYS, (match, word = "", space = "", verse, says) => (isBare(word) ? `${word}${space}verse ${verse}${says}` : match))
        .replace(READ_FROM, "$1verse $2")
}

export function normalizeReferences(text: string, cacheData: Pick<BibleReferenceData, "referenceIndex" | "bookNames">): string {
    let normalized = text
    const books = lastWords(cacheData.bookNames)

    // "2 Timothy's chapter 2"
    normalized = normalized.replace(new RegExp(`(\\p{L}+)['’]s(?=[\\s,.]+(?:${CHAPTER_PATTERN})${WORD_END})`, "giu"), (match, book) => (books.has(book.toLowerCase()) ? book : match))

    // 1. Remove punctuation that breaks numbered books and normalize ordinal book prefixes (e.g., "1, john 4" or "first, john" -> "1 john")
    normalized = normalized.replace(new RegExp(`${WORD_START}([1-3]|${ORDINAL_PREFIX_PATTERN})\\s*[,.\\-_]\\s*(${LETTER}+)`, "giu"), "$1 $2")
    normalized = normalized.replace(new RegExp(`${WORD_START}(${ORDINAL_PREFIX_PATTERN})\\s+(${LETTER}+)`, "giu"), (match) => normalizeBookName(match))

    // 2. Normalize plural or localized book names (e.g., "Psalms" -> "Psalm")
    for (const [plural, singular] of Object.entries(PSALM_NORMALIZATION_MAP)) {
        normalized = normalized.replace(new RegExp(`${WORD_START}${plural}${WORD_END}`, "giu"), singular)
    }

    // Digits said one by one: "psalm 1 1 9" -> "psalm 119". No other book has a hundred chapters.
    normalized = normalized.replace(new RegExp(`${WORD_START}(${PSALM_PATTERN})\\s+1\\s+([0-5])\\s+(\\d)${WORD_END}(?!:)`, "giu"), "$1 1$2$3")

    // "Acts of, uh, 16" -> "Acts 16" and "Isaiah. Chapter 50" -> "Isaiah chapter 50"
    const fillers = `(?:(?:${OF_PATTERN}|${FILLER_PATTERN})[\\s,.]+)`
    normalized = normalized.replace(new RegExp(`${WORD_START}(${LETTER}+)[\\s,.]+(?:${fillers}+(?=\\d)|${fillers}*(?=(?:${CHAPTER_PATTERN})${WORD_END}))`, "giu"), (match, book) => (books.has(book.toLowerCase()) ? `${book} ` : match))

    // 3. Inverted structure: "verse 16 of John chapter 3" or "16th verse of John chapter 3" -> "John 3:16"
    const invertedRegex = new RegExp(`${WORD_START}(?:(?:${THE_PATTERN})\\s+)?(?:${VERSE_PATTERN})?\\s*(\\d+)\\s+(?:(?:${VERSE_PATTERN})\\s+)?(?:${OF_PATTERN})\\s+([1-3]?\\s*${LETTER}+?)(?:\\s+(?:${CHAPTER_PATTERN}))?\\s+(\\d+)${WORD_END}`, "giu")
    normalized = normalized.replace(invertedRegex, (_, verse, book, chap) => {
        const cleanBook = book.trim().replace(new RegExp(`\\s+(?:${CHAPTER_PATTERN})$`, "iu"), "")
        return `${cleanBook} ${chap}:${verse}`
    })

    // 4. Trailing verse ordinal/word: "John chapter 3, the 16th verse" -> "John 3:16"
    const trailingVerseRegex = new RegExp(`${WORD_START}((?:[1-3]\\s+)?${LETTER}+?)(?:\\s+(?:${CHAPTER_PATTERN}))?\\s+(\\d+)[,\\s]+(?:(?:${THE_PATTERN})\\s+)?(\\d+)\\s+(?:${VERSE_PATTERN})${WORD_END}`, "giu")
    normalized = normalized.replace(trailingVerseRegex, (_, book, chap, verse) => {
        const cleanBook = book.trim().replace(new RegExp(`\\s+(?:${CHAPTER_PATTERN})$`, "iu"), "")
        return `${cleanBook} ${chap}:${verse}`
    })

    // 5. Ordinal chapter structure: "the 8th chapter of Romans" -> "Romans 8"
    const ordinalChapterRegex = new RegExp(`${WORD_START}(?:(?:${THE_PATTERN})\\s+)?(\\d+)\\s+(?:${CHAPTER_PATTERN}|${PSALM_PATTERN})\\s+(?:${OF_PATTERN})\\s+([1-3]?\\s*${LETTER}+)${WORD_END}`, "giu")
    normalized = normalized.replace(ordinalChapterRegex, "$2 $1")

    // 6. Ordinal psalm phrasing: "the 23rd psalm" -> "Psalm 23"
    const ordinalPsalmRegex = new RegExp(`${WORD_START}(?:(?:${THE_PATTERN})\\s+)?(\\d+)\\s+(${PSALM_PATTERN})${WORD_END}(?!\\s+\\d)`, "giu")
    normalized = normalized.replace(ordinalPsalmRegex, "$2 $1")

    // 7. Single-chapter book handler: convert "Philemon verse 6" -> "Philemon 1:6"
    const singleChapterRegex = new RegExp(`${WORD_START}((?:[1-3]\\s+)?${LETTER}+)\\s+(?:${VERSE_PATTERN})?\\s*(\\d+)${WORD_END}(?![:\\d])`, "giu")
    normalized = normalized.replace(singleChapterRegex, (match, book, num) => {
        if (isSingleChapterBook(book, cacheData)) {
            return `${book} 1:${num}`
        }
        return match
    })

    // 8. Standard spoken reference conversion: "Mark chapter 8 and 22", "Mark 8 verse 22" or "Mark 8 and 22" -> "Mark 8:22"
    const standardRefRegex = new RegExp(`${WORD_START}((?:[1-3]\\s+)?${LETTER}+?)(?:\\s+(?:${CHAPTER_PATTERN}))?\\s+(\\d+)\\s+((?:${JOINER_PATTERN})|(?:${VERSE_PATTERN}))\\s+(\\d+)(?:\\s*(?:[-–—]|${RANGE_PATTERN})\\s*(\\d+))?${WORD_END}`, "giu")
    normalized = normalized.replace(standardRefRegex, (match, book, chap, joiner, vStart, vEnd) => {
        const cleanBook = book.trim().replace(new RegExp(`\\s+(?:${CHAPTER_PATTERN})$`, "iu"), "")
        if (!books.has(cleanBook.toLowerCase().split(/\s+/).pop()!)) return match // "of that chapter 13 verse 16"
        const joinerStr = (joiner || "").toLowerCase()
        const isJoinerWord = new RegExp(`^(?:${JOINER_PATTERN})$`, "i").test(joinerStr)
        // "Genesis 1 and 2" is two chapters, not chapter 1 verse 2
        if (isJoinerWord && Number(vStart) === Number(chap) + 1) return match
        return vEnd ? `${cleanBook} ${chap}:${vStart}-${vEnd}` : `${cleanBook} ${chap}:${vStart}`
    })

    // 9. Safe dot/comma/space reference formatting: convert "John 3.16" or "John 4 7" -> "John 4:7"
    normalized = normalized.replace(SPACED_REFERENCE, (match, book, chap, verse) => {
        const refKey = `${book.trim().toLowerCase()} ${chap}`
        if (cacheData.referenceIndex.has(refKey)) {
            return `${book} ${chap}:${verse}`
        }
        return match
    })

    // 10. Split concatenated 3- and 4-digit reference numbers (e.g., "John 316" -> "John 3:16", "Psalms 4610" -> "Psalms 46:10")
    normalized = normalized.replace(JOINED_REFERENCE, (match, book, digits) => {
        if (cacheData.referenceIndex.has(`${book.toLowerCase()} ${digits}`)) return match // "Psalm 103"

        let chap = 0
        let verse = 0
        if (digits.length === 3) {
            chap = parseInt(digits.slice(0, 1), 10)
            verse = parseInt(digits.slice(1), 10)
        } else if (digits.length === 4) {
            chap = parseInt(digits.slice(0, 2), 10)
            verse = parseInt(digits.slice(2), 10)
        }

        const refKey = `${book.toLowerCase()} ${chap}`
        const chapterData = cacheData.referenceIndex.get(refKey)

        if (chapterData && verse >= 1 && verse <= chapterData.verseCount) {
            return `${book} ${chap}:${verse}`
        }

        return match
    })

    return normalized
}

// Resolves single-chapter books dynamically using reference index metadata.
function isSingleChapterBook(bookName: string, cacheData: Pick<BibleReferenceData, "referenceIndex">): boolean {
    const lowerBook = bookName.toLowerCase().trim()
    const chap1Key = `${lowerBook} 1`
    const chap2Key = `${lowerBook} 2`
    return cacheData.referenceIndex.has(chap1Key) && !cacheData.referenceIndex.has(chap2Key)
}

/////

// Parses a scripture reference string
function parseReference(ref: string) {
    // [Book Name] [Chapter]:[StartVerse](-[EndVerse])?
    const regex = /^(.+?)\s+(\d+):(\d+)(?:-(\d+))?$/u
    const match = ref.trim().match(regex)
    if (!match) return null

    const [, book, rawChapter, rawStart, rawEnd] = match

    const chapter = parseInt(rawChapter, 10)
    const startVerse = parseInt(rawStart, 10)
    const endVerse = rawEnd ? parseInt(rawEnd, 10) : startVerse

    if (chapter <= 0 || startVerse <= 0 || endVerse < startVerse) return null

    return { book: book.trim(), chapter, startVerse, endVerse }
}

// checks if containerRef is or has targetRef
// isReferenceWithin("Matthew 7:1-2", "Matthew 7:1-6") = true
// isReferenceWithin("Matthew 7:1-8", "Matthew 7:1-6") = false
export function isReferenceWithin(containerRef: string, targetRef: string): boolean {
    const target = parseReference(targetRef)
    const container = parseReference(containerRef)
    if (!target || !container) return false

    if (target.book.toLowerCase() !== container.book.toLowerCase() || target.chapter !== container.chapter) return false
    if (target.startVerse < container.startVerse) return false
    if (target.endVerse > container.endVerse) return false

    return true
}
