// Words of any language, written so that they can be compared.

// Vowel points, stress and tone that most writing leaves out. Combining marks of other scripts are
// the vowels themselves, without which words of Hindi, Tamil or Thai become one another.
const OPTIONAL_MARKS = /[̀-֑ͯ-ׇֽֿׁׂׅׄؐ-ؚـً-ٰٟۖ-ۜ۟-۪ۨ-ۭ]/g
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu // joiners, soft hyphens, direction marks
const DIGIT = /(?![0-9])\p{Nd}/gu

// The same letter, typed in several ways.
const SAME_LETTER: Record<string, string> = {
    أ: "ا",
    إ: "ا",
    آ: "ا",
    ٱ: "ا",
    ى: "ي",
    ی: "ي",
    ة: "ه",
    ہ: "ه",
    ۂ: "ه",
    ۃ: "ه",
    ک: "ك",
    ş: "ș",
    ţ: "ț"
}
const SAME_LETTERS = new RegExp(`[${Object.keys(SAME_LETTER).join("")}]`, "g")

/** ۳, ३ and ３ are 3. */
export function plainDigits(text: string): string {
    return text.replace(DIGIT, (digit) => {
        // every script has its ten digits in a row
        const code = digit.codePointAt(0)!
        let zero = code
        while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--
        return String(code - zero)
    })
}

/** Lower case, one way of typing each letter, and nothing that cannot be seen. */
export function plainText(text: string): string {
    return plainDigits(text.normalize("NFKC"))
        .toLowerCase()
        .normalize("NFC")
        .replace(INVISIBLE, "")
        .replace(OPTIONAL_MARKS, "")
        .replace(SAME_LETTERS, (letter) => SAME_LETTER[letter])
}

// \b only knows the letters a to z: it finds no "Éxodo", and nothing at all in most languages.
// Scripts without spaces have no such edges.
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}"
/** In a regular expression with the "u" flag: a letter with its marks, and the beginning and the end of a word. */
export const LETTER = "[\\p{L}\\p{M}]"
export const WORD_START = "(?<![\\p{L}\\p{M}\\p{N}_])"
export const WORD_END = "(?![\\p{L}\\p{M}\\p{N}_])"

const isUnspaced = (letter: string | undefined) => !!letter && new RegExp(`[${UNSPACED}]`, "u").test(letter)
/** The pattern for a name, as a word of its own where the script has words. */
export function wholeWord(pattern: string): string {
    const letters = [...pattern]
    return `${isUnspaced(letters[0]) ? "" : WORD_START}${pattern}${isUnspaced(letters[letters.length - 1]) ? "" : "(?![\\p{L}\\p{M}_])"}`
}

/** The name of a book as it is compared: "1. Mose", "1-е Коринфянам" and "१ शमूएल" begin with the number alone. */
export function bookKey(name: string): string {
    return plainText(name)
        .replace(/^(\d+)(?:-?[\p{L}\p{M}]{1,4}(?=\s)|\s*[.\-)])?\s*/u, "$1 ")
        .replace(/\s+/g, " ")
        .trim()
}
export const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
