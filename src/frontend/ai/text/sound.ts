// Text reduced to how it sounds, in any script, for speech that is written in other words than the
// book has: old and new spelling, words joined or apart, signs that are heard alike or hardly at all.
// Both sides are reduced in the same way, so a rule that fits one language badly costs little.
import { plainText } from "./words"

// Brahmi scripts from Devanagari to Malayalam have the same letter at the same place of their block.
const INDIC = /[ऀ-ൿ]/
// candrabindu, anusvara, visarga and nukta, the sign for u (barely said at the end of a word, and
// written or not) and the one for no vowel
const HARDLY_HEARD = [0x01, 0x02, 0x03, 0x3c, 0x41, 0x4d]
// Short and long e and o, which older books write alike in the south of India: letters, then signs.
const LONG_VOWELS: Record<number, number> = { 0x0e: 0x0f, 0x12: 0x13, 0x46: 0x47, 0x4a: 0x4b }
// letters without a vowel in Malayalam and Bengali, and the signs of Gurmukhi that are left out at times
const INDIC_SAME: Record<string, string> = {
    "\u0d7a": "\u0d23",
    "\u0d7b": "\u0d28",
    "\u0d7c": "\u0d30",
    "\u0d7d": "\u0d32",
    "\u0d7e": "\u0d33",
    "\u0d7f": "\u0d15",
    "\u0d4e": "\u0d30",
    "\u0d57": "\u0d4c",
    "\u09ce": "\u09a4",
    "\u0a70": "",
    "\u0a71": ""
}

const LATIN_SAME: Record<string, string> = {
    ß: "ss",
    æ: "ae",
    œ: "oe",
    ø: "o",
    đ: "d",
    ð: "d",
    þ: "th",
    ł: "l",
    ı: "i",
    ħ: "h",
    ŋ: "ng",
    ə: "e",
    ɛ: "e",
    ɔ: "o",
    ɗ: "d",
    ɓ: "b",
    ƙ: "k"
}
const GREEK_SAME: [RegExp, string][] = [
    [/ου/g, "u"],
    [/αι/g, "ε"],
    [/[εουη]ι|[ηυι]/g, "ι"],
    [/ω/g, "ο"],
    [/ς/g, "σ"]
]
const CYRILLIC_SAME: Record<string, string> = {
    ё: "е",
    й: "и",
    ъ: "",
    ь: "",
    ѣ: "е",
    і: "и",
    ї: "и",
    є: "е",
    ґ: "г",
    ў: "у"
}
const ARABIC_SAME: Record<string, string> = {
    ئ: "ي",
    ؤ: "و",
    ء: "",
    ھ: "ه",
    ے: "ي",
    ۓ: "ي",
    ں: "ن"
}
// final letters, and the vowels that are written only at times
const HEBREW_SAME: Record<string, string> = {
    ך: "כ",
    ם: "מ",
    ן: "נ",
    ף: "פ",
    ץ: "צ",
    ו: "",
    י: ""
}
const ETHIOPIC_SAME: [number, number][] = [
    [0x1210, 0x1200],
    [0x1280, 0x1200],
    [0x1220, 0x1230],
    [0x12d0, 0x12a0],
    [0x1340, 0x1338]
]
const THAI_TONES = /[็-์ๆໆ່-໌]/g

const each = (same: Record<string, string>) => (text: string) => [...text].map((letter) => same[letter] ?? letter).join("")
const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "")

function indic(text: string): string {
    const letters = [...text.normalize("NFD")].map((letter) => INDIC_SAME[letter] ?? letter).join("")
    let sound = ""
    for (let i = 0; i < letters.length; i++) {
        const code = letters.charCodeAt(i)
        const place = code & 0x7f
        if (!INDIC.test(letters[i])) sound += letters[i]
        else if (!HARDLY_HEARD.includes(place)) sound += String.fromCharCode(code - place + (LONG_VOWELS[place] ?? place))
    }
    return sound
}

interface Script {
    name: string
    letters: RegExp
    fold?: (text: string) => string
    /** Letters that are looked up together. */
    gram: number
    /** How much a letter says, compared with one of an Indian script: a Chinese one is a syllable, a Latin one less. */
    weight: number
}

const SCRIPTS: Script[] = [
    {
        name: "latin",
        letters: /\p{Script=Latin}/u,
        fold: (text) => each(LATIN_SAME)(withoutAccents(text)),
        gram: 5,
        weight: 0.7
    },
    {
        name: "greek",
        letters: /\p{Script=Greek}/u,
        fold: (text) => GREEK_SAME.reduce((sound, [from, to]) => sound.replace(from, to), withoutAccents(text)),
        gram: 5,
        weight: 0.7
    },
    {
        name: "cyrillic",
        letters: /\p{Script=Cyrillic}/u,
        fold: (text) => each(CYRILLIC_SAME)(text),
        gram: 5,
        weight: 0.7
    },
    {
        name: "arabic",
        letters: /\p{Script=Arabic}/u,
        fold: each(ARABIC_SAME),
        gram: 4,
        weight: 0.9
    },
    {
        name: "hebrew",
        letters: /\p{Script=Hebrew}/u,
        fold: each(HEBREW_SAME),
        gram: 4,
        weight: 1
    },
    ...["Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam"].map((name) => ({
        name: name.toLowerCase(),
        letters: new RegExp(`\\p{Script=${name}}`, "u"),
        fold: indic,
        gram: 4,
        weight: 1
    })),
    {
        name: "sinhala",
        letters: /\p{Script=Sinhala}/u,
        fold: (text) => text.replace(/[ඁ-ඃ්]/g, ""),
        gram: 4,
        weight: 1
    },
    {
        name: "thai",
        letters: /[\p{Script=Thai}\p{Script=Lao}]/u,
        fold: (text) => text.replace(/เเ/g, "แ").replace(THAI_TONES, ""),
        gram: 4,
        weight: 0.9
    },
    { name: "khmer", letters: /\p{Script=Khmer}/u, gram: 4, weight: 0.9 },
    { name: "burmese", letters: /\p{Script=Myanmar}/u, gram: 4, weight: 0.9 },
    // letter by letter, for a syllable is rarely misheard as a whole
    {
        name: "korean",
        letters: /\p{Script=Hangul}/u,
        fold: (text) => text.normalize("NFD"),
        gram: 5,
        weight: 0.8
    },
    {
        name: "chinese",
        letters: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u,
        fold: (text) => text.replace(/[ァ-ヶ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60)).replace(/ー/g, ""),
        gram: 2,
        weight: 2
    },
    {
        name: "ethiopic",
        letters: /\p{Script=Ethiopic}/u,
        fold: (text) => text.replace(/[ሀ-፿]/g, (letter) => foldEthiopic(letter.charCodeAt(0))),
        gram: 3,
        weight: 1.4
    }
]
// two of these scripts are written at once in Japanese, and by a model that hears two languages
const OTHER: Script = {
    name: "other",
    letters: /\p{L}/u,
    fold: withoutAccents,
    gram: 4,
    weight: 0.8
}

function foldEthiopic(code: number): string {
    const same = ETHIOPIC_SAME.find(([from]) => code >= from && code < from + 8)
    return String.fromCharCode(same ? code - same[0] + same[1] : code)
}

/** The script that most of a text is written in. */
export function scriptOf(text: string): Script | null {
    const counts = new Map<Script, number>()
    for (const letter of text.slice(0, 2000)) {
        if (!/\p{L}/u.test(letter)) continue
        const script = SCRIPTS.find(({ letters }) => letters.test(letter)) || OTHER
        counts.set(script, (counts.get(script) || 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || null
}

/** What a text sounds like, without spaces. Only the letters of the script count. */
export function soundOf(text: string, script: Script): string {
    const isSpoken = (letter: string) => script.letters.test(letter) || (script !== OTHER && /\p{M}/u.test(letter))
    const words = plainText(text)
        .split(/\s+/)
        .map((word) => [...word].filter(isSpoken).join(""))
    return words
        .map((word) => (script.fold ? script.fold(word) : word))
        .join("")
        .replace(/(.)\1+/gu, "$1")
}
export type { Script }
