import { CHAPTER_PATTERN } from "./referenceDictionary"

export const COMMON_MISHEARINGS: Record<string, string> = {
    // Phonetic & ASR Mishearings
    palm: "psalm",
    palms: "psalms",
    genes: "genesis",
    joan: "jonah",
    ask: "exodus",
    genius: "genesis",
    exit: "exodus",
    josh: "joshua",
    ester: "esther",
    proverb: "proverbs",
    jeremy: "jeremiah",
    lamentation: "lamentations",
    jose: "joseph",
    hose: "hosea",
    jewel: "joel",
    mica: "micah",
    johny: "john",
    romance: "romans",
    corinthian: "corinthians",
    galatian: "galatians",
    ephesian: "ephesians",
    colossian: "colossians",
    collisions: "colossians",
    philman: "philemon",
    philamon: "philemon",
    filman: "philemon",
    hebrew: "hebrews",
    revelations: "revelation",
    revolution: "revelation",
    revolutions: "revelation",

    // Common Book Abbreviations
    mat: "matthew",
    matt: "matthew",
    gen: "genesis",
    ex: "exodus",
    lev: "leviticus",
    num: "numbers",
    deut: "deuteronomy",
    sam: "samuel",
    ps: "psalms",
    psa: "psalms",
    prov: "proverbs",
    eccl: "ecclesiastes",
    isa: "isaiah",
    jer: "jeremiah",
    dan: "daniel",
    hos: "hosea",
    hab: "habakkuk",
    zeph: "zephaniah",
    hag: "haggai",
    zech: "zechariah",
    mal: "malachi",
    rom: "romans",
    cor: "corinthians",
    gal: "galatians",
    eph: "ephesians",
    phil: "philippians",
    col: "colossians",
    thess: "thessalonians",
    tim: "timothy",
    heb: "hebrews",
    rev: "revelation",

    // Ordinal Number Mishearings
    thirst: "first",
    sec: "second",
    turd: "third",
    ford: "fourth",

    // Other Mishearings
    cha: "chapter",

    // Names in other languages, said among English
    ulpathi: "genesis",
    ulpatti: "genesis",
    purappadu: "exodus",
    sankeerthanam: "psalms",
    sankeerthanangal: "psalms",
    sankirthanam: "psalms",
    sadrishyavakyangal: "proverbs",
    isaya: "isaiah",
    isiah: "isaiah",
    esaiah: "isaiah",
    eshia: "isaiah",
    eshaya: "isaiah",
    yeshayya: "isaiah",
    yesaya: "isaiah",
    jeremia: "jeremiah",
    yeremia: "jeremiah",
    mathai: "matthew",
    matthai: "matthew",
    marcos: "mark",
    markose: "mark",
    lucas: "luke",
    lukas: "luke",
    lukose: "luke",
    yohannan: "john",
    romar: "romans",
    corinthiar: "corinthians",
    korinthiar: "corinthians",
    galathiar: "galatians",
    ephesiar: "ephesians",
    philippiar: "philippians",
    kolosiar: "colossians",
    timotheos: "timothy",
    timotheus: "timothy",
    thessalonikiar: "thessalonians",
    ebrayar: "hebrews",
    hebrayar: "hebrews",
    velippadu: "revelation"
}

// "Asia, chapter 5": words that are only a book when a chapter follows
const BEFORE_CHAPTER: Record<string, string> = { asia: "isaiah", aisha: "isaiah" }
const BEFORE_CHAPTER_REGEX = new RegExp(`(?<!\\p{L})(${Object.keys(BEFORE_CHAPTER).join("|")})(?=[\\s,.]+(?:${CHAPTER_PATTERN})(?!\\p{L}))`, "gu")

// "Romans 12 was 2", once the numbers are digits
const VERSE_MISHEARD = /(\d+)[\s,]+(?:was|worse|versus|whereas)\s+(?=\d)/giu
export const normalizeMisheardVerse = (text: string) => text.replace(VERSE_MISHEARD, "$1 verse ")

export function normalizeMishearings(text: string): string {
    let normalized = text
        .toLowerCase()
        .replace(/(?<!\p{L})acts? of (?:the )?apostles?(?!\p{L})/gu, "acts")
        .replace(BEFORE_CHAPTER_REGEX, (word) => BEFORE_CHAPTER[word])

    const mishearingKeys = Object.keys(COMMON_MISHEARINGS).sort((a, b) => b.length - a.length)
    const mishearingRegex = new RegExp(`(?<!\\p{L})(${mishearingKeys.join("|")})(?!\\p{L})`, "giu")

    return normalized.replace(mishearingRegex, (match) => {
        return COMMON_MISHEARINGS[match.toLowerCase()] || match
    })
}
