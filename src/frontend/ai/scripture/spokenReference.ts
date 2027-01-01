// Finds "book, number, number" in any language. What is said between them differs from one language
// to the next, and the ends of the words too, but the chapter comes before the verse in all of them.
import { scriptOf, soundOf, type Script } from "../text/sound"
import { bookKey, plainText } from "../text/words"
import type { BibleReferenceData } from "./BibleCacheManager"
import { ORDINAL_WORDS } from "./ordinalWords"

// For a number that belongs to the book already at hand. Compared by sound and without their ends.
const CHAPTER_WORDS = "глава розділ κεφάλαιο פרק إصحاح الإصحاح أصحاح الأصحاح الفصل باب अध्याय অধ্যায় ਅਧਿਆਇ અધ્યાય ଅଧ୍ୟାୟ அதிகாரம் అధ్యాయం ಅಧ್ಯಾಯ അധ്യായം അദ്ധ്യായം ചാപ്റ്റർ පරිච්ඡේදය บท ບົດ ជំពូក အခန်းကြီး 장 편 章 篇 ምዕራፍ"
const VERSE_WORDS = "стих вірш στίχος εδάφιο פסוק آية الآية عدد العدد آیت पद वचन आयत ओवी পদ ਆਇਤ કલમ ପଦ வசனம் వచనం ವಚನ വാക്യം വേർസ് පදය ข้อ ຂໍ້ ខ အခန်းငယ် 절 节 節 ቁጥር"

// "The Roman letter" in one word is the book of Romans.
const BOOK_WORDS = "ലേഖനം സുവിശേഷം പുസ്തകം"

const NAME_SHARE = 0.65 // of a name that has to be heard, for its end changes
const SHORTEST_NAME = 3
const TO_CHAPTER = 4 // words between the book and its chapter
const TO_VERSE = 3
const TO_RANGE = 2
const TO_END = 12 // words after it

const TO_BOOK = 9 // words from a verse back to its book

type Token = { number: number; text: string } | { number?: undefined; text: string; sound: string }
interface Book {
    key: string
    sound: string
    enough: number
    number: number // of "1 John"
}
export interface SpokenReference {
    book: string // as in the reference index
    chapter: number
    verse: number
    lastVerse?: number
    end: number // words after it, the fewer the later
}

const TENS_DIGITS: Record<string, number> = {}
;["〇零", "一일", "二이两兩", "三삼", "四사", "五오", "六육륙", "七칠", "八팔", "九구"].forEach((digits, value) => [...digits].forEach((digit) => (TENS_DIGITS[digit] = value)))
const TENS_NUMBER = new RegExp(`([${Object.keys(TENS_DIGITS).join("")}十십百백]+)(?=\\s*[章篇節节장편절])`, "gu")
/** 三十六 and 삼십육 are 36, where a chapter or a verse follows. */
function readTens(text: string): string {
    return text.replace(TENS_NUMBER, (said) => {
        if (!/[十십百백]/u.test(said)) return [...said].map((digit) => TENS_DIGITS[digit]).join("")
        let sum = 0
        let digit: number | null = null
        for (const sign of said) {
            if ("十십".includes(sign)) sum += (digit ?? 1) * 10
            else if ("百백".includes(sign)) sum += (digit ?? 1) * 100
            else {
                digit = TENS_DIGITS[sign]
                continue
            }
            digit = null
        }
        return String(sum + (digit || 0))
    })
}

export class SpokenReferenceFinder {
    private script: Script | null
    private books: Book[]
    private chapterWords: string[]
    private verseWords: string[]
    private bookWords: string[]
    private ordinals: { sound: string; number: number }[]
    private unspaced: boolean

    constructor(private cacheData: Pick<BibleReferenceData, "referenceIndex" | "bookNames">) {
        this.script = scriptOf(cacheData.bookNames.join(" "))
        this.unspaced = ["chinese", "thai", "khmer", "burmese"].includes(this.script?.name || "")
        const sound = (text: string) => (this.script ? soundOf(text, this.script) : "")
        const words = (text: string) => text.split(" ").map(sound).filter(Boolean)
        this.chapterWords = words(CHAPTER_WORDS)
        this.verseWords = words(VERSE_WORDS)
        this.bookWords = words(BOOK_WORDS)
        this.ordinals = ORDINAL_WORDS.flatMap((line) => line.split(" ").flatMap((forms, i) => forms.split("/").map((form) => ({ sound: sound(form), number: i + 1 })))).filter(({ sound }) => sound)
        this.books = cacheData.bookNames
            .map((name) => {
                const key = bookKey(name)
                const letters = sound(key)
                const enough = this.unspaced ? letters.length : Math.max(Math.min(SHORTEST_NAME, letters.length), Math.ceil(letters.length * NAME_SHARE))
                return {
                    key,
                    sound: letters,
                    enough,
                    number: Number(key.match(/^\d+/)?.[0] || 0)
                }
            })
            .filter((book) => book.sound.length > (this.unspaced ? 1 : 2))
    }

    get isLatin() {
        return !this.script || this.script.name === "latin"
    }

    /** @param current the book and chapter at hand, which a verse without them belongs to */
    find(transcript: string, current?: { book: string; chapter: number }): SpokenReference | null {
        if (!this.script) return null
        const tokens = this.read(transcript)
        for (let i = tokens.length - 1; i >= 0; i--) {
            const found = this.findFrom(tokens, i, current) || (current && this.findVerse(tokens, i, current))
            if (found && found.end <= TO_END) return found
        }
        return null
    }

    private read(transcript: string): Token[] {
        const text = readTens(plainText(transcript))
        const tokens = (text.match(/\d+|[\p{L}\p{M}]+/gu) || []).flatMap((word): Token[] => {
            if (/^\d/.test(word)) return [{ number: Number(word), text: word }]
            const sound = soundOf(word, this.script!)
            return sound ? [{ text: word, sound }] : []
        })

        const numbers = tokens.map((token, i) => this.ordinalAt(tokens, i))
        return tokens.flatMap((token, i): Token[] => {
            const number = numbers[i]
            if (!number) return [token]
            // "the third, 3, chapter"
            return tokens.slice(i + 1, i + 3).some((next) => next.number === number) ? [] : [{ number, text: String(number) }]
        })
    }
    // "First" is a number only where a chapter, a verse or a numbered book is counted.
    private ordinalAt(tokens: Token[], at: number): number {
        const token = tokens[at]
        if (token.number !== undefined) return 0
        const said = this.ordinals.filter(({ sound }) => isWord(token.sound, sound)).sort((a, b) => b.sound.length - a.sound.length)[0]
        if (!said) return 0

        const next = tokens[at + 1]
        const isCounted = [next, tokens[at - 1]].some((other) => other && other.number === undefined && [...this.chapterWords, ...this.verseWords].some((word) => isWord(other.sound, word)))
        return isCounted || next?.number !== undefined || (next && this.bookAt([{ number: said.number, text: "" }, next], 1)?.number) ? said.number : 0
    }

    private findFrom(tokens: Token[], at: number, current?: { book: string; chapter: number }): SpokenReference | null {
        const book = this.bookAt(tokens, at)
        if (!book) return null

        const chapterAt = this.nextNumber(tokens, book.next, TO_CHAPTER)
        if (chapterAt < 0) return null
        const count = (chapter: number) => this.cacheData.referenceIndex.get(`${book.key} ${chapter}`)?.verseCount || 0
        const chapter = tokens[chapterAt].number!

        // "3 16" written as 316
        if (!count(chapter)) {
            const digits = tokens[chapterAt].text
            for (let length = digits.length - 1; length > 0; length--) {
                const [first, second] = [Number(digits.slice(0, length)), Number(digits.slice(length))]
                if (second && second <= count(first))
                    return {
                        book: book.key,
                        chapter: first,
                        verse: second,
                        end: tokens.length - 1 - chapterAt
                    }
            }
            return null
        }

        const verseAt = this.nextNumber(tokens, chapterAt + 1, TO_VERSE)
        // the chapter was missed when the only number is that of a verse
        const isVerse = verseAt < 0 && this.isFollowedBy(tokens, chapterAt, this.verseWords)
        if (isVerse) return current && bookKey(current.book) === book.key ? this.findVerse(tokens, chapterAt, current) : null
        const verse = verseAt < 0 ? 0 : tokens[verseAt].number!
        if (!verse || verse > count(chapter))
            return {
                book: book.key,
                chapter,
                verse: 0,
                end: tokens.length - 1 - chapterAt
            }

        const lastAt = this.nextNumber(tokens, verseAt + 1, TO_RANGE)
        const last = lastAt < 0 ? 0 : tokens[lastAt].number!
        if (last > verse && last <= count(chapter))
            return {
                book: book.key,
                chapter,
                verse,
                lastVerse: last,
                end: tokens.length - 1 - lastAt
            }
        return { book: book.key, chapter, verse, end: tokens.length - 1 - verseAt }
    }

    // The book whose name begins at this word, and the word after it.
    private bookAt(tokens: Token[], at: number): (Book & { next: number }) | null {
        if (tokens[at].number !== undefined) return null
        const said: string[] = []
        for (let i = at; i < tokens.length && i < at + 4; i++) {
            const token = tokens[i]
            if (token.number !== undefined) break
            said.push(token.sound)
        }
        const text = said.join("")
        const before = tokens[at - 1]?.number ?? 0

        const bookWord = this.bookWords.map((word) => said[0].indexOf(word.slice(0, -1))).find((start) => start > 0)
        const nameLength = bookWord || said[0].length

        let best: (Book & { shared: number }) | null = null
        for (const book of this.books) {
            // "1 John" is not "John"
            if (book.number && book.number !== before) continue
            const shared = this.unspaced ? (said[0].includes(book.sound) ? book.sound.length : 0) : sharedStart(text, book.sound)
            // a word can go on after a name, but not long after
            if (shared < book.enough || (!this.unspaced && shared < nameLength * 0.5)) continue
            if (!best || shared > best.shared || (shared === best.shared && (book.number > best.number || (book.number === best.number && book.sound.length < best.sound.length)))) best = { ...book, shared }
        }
        if (!best) return null
        let next = at + 1
        for (let length = said[0].length; length < best.shared && next < at + said.length; next++) length += said[next - at].length
        return { ...best, next }
    }

    private nextNumber(tokens: Token[], from: number, within: number): number {
        for (let i = from; i < tokens.length && i <= from + within; i++) {
            if (tokens[i].number !== undefined) return i
            if (this.bookAt(tokens, i)) return -1
        }
        return -1
    }

    // "Verse 16" alone, with the number on either side.
    private findVerse(tokens: Token[], at: number, { book, chapter }: { book: string; chapter: number }): SpokenReference | null {
        const number = tokens[at].number
        if (!number || !this.isNamed(tokens, at, this.verseWords)) return null
        for (let i = at - 1; i >= 0 && i >= at - TO_BOOK; i--) {
            const other = this.bookAt(tokens, i)
            if (other && other.key !== bookKey(book)) return null
        }
        for (let i = at - 1; i >= 0 && i >= at - 1 - TO_VERSE; i--) {
            const said = tokens[i].number
            if (said && this.isNamed(tokens, i, this.chapterWords)) {
                chapter = said
                break
            }
        }
        const count = this.cacheData.referenceIndex.get(`${bookKey(book)} ${chapter}`)?.verseCount || 0
        return number <= count
            ? {
                  book: bookKey(book),
                  chapter,
                  verse: number,
                  end: tokens.length - 1 - at
              }
            : null
    }
    private isNamed(tokens: Token[], at: number, names: string[]): boolean {
        // "16-ാം വാക്യം": an ending can be between them
        for (const i of [at + 1, at + 2, at - 1]) {
            const token = tokens[i]
            if (!token) continue
            if (token.number !== undefined) {
                if (i > at) break
                continue
            }
            if (names.some((name) => isWord(token.sound, name))) return true
        }
        return false
    }
    private isFollowedBy(tokens: Token[], at: number, names: string[]): boolean {
        return tokens.slice(at + 1, at + 3).some((token) => token.number === undefined && names.some((name) => isWord(token.sound, name)))
    }
}

// Its end changes.
function isWord(said: string, word: string): boolean {
    return said.startsWith(word.length > 4 ? word.slice(0, -1) : word)
}

function sharedStart(a: string, b: string): number {
    let length = 0
    while (length < a.length && length < b.length && a[length] === b[length]) length++
    return length
}
