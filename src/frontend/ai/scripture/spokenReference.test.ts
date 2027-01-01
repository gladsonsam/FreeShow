import { describe, expect, it } from "vitest"
import { buildBibleCache } from "./buildBibleCache"
import { BibleSearchDetector } from "./BibleSearchDetector"
import { ORDINAL_WORDS } from "./ordinalWords"
import { scriptOf, soundOf } from "../text/sound"

const ALL = [1, 19, 43, 46, 62, 66]
const CHAPTERS: Record<number, number> = {
    1: 50,
    19: 150,
    43: 21,
    46: 16,
    62: 5,
    66: 22
}
async function bible(names: string[]) {
    const books = names.map((name, i) => ({
        name,
        number: ALL[i],
        chapters: Array.from({ length: CHAPTERS[ALL[i]] }, (_, c) => ({
            number: c + 1,
            verses: Array.from({ length: 40 }, (_, v) => ({
                number: v + 1,
                text: ""
            }))
        }))
    }))
    return new BibleSearchDetector(await buildBibleCache({ books }))
}

// Genesis, Psalms, John, 1 Corinthians, 1 John, Revelation as Bibles in these languages name them
const LANGUAGES: Record<string, { names: string[]; said: [string, string][]; passage?: [string, string][] }> = {
    Malayalam: {
        names: ["ഉല്പത്തി", "സങ്കീൎത്തനങ്ങൾ", "യോഹന്നാൻ", "൧. കൊരിന്ത്യർ", "൧. യോഹന്നാൻ", "വെളിപ്പാടു"],
        said: [
            ["യോഹന്നാൻ 3-ന്റെ 16 വായിക്കാം", "43.3.16"],
            ["യോഹന്നാന്റെ സുവിശേഷം 3-ാം അധ്യായം 16-ാം വാക്യം", "43.3.16"],
            ["നമുക്ക് സങ്കീർത്തനം 139-ന്റെ 14 നോക്കാം", "19.139.14"],
            ["1 കൊരിന്ത്യർ 11-ാം അദ്ധ്യായം 23 മുതൽ 26 വരെ", "46.11.23-26"],
            ["1 യോഹന്നാൻ 4 8", "62.4.8"],
            ["യോഹന്നാന്റെ സുവിശേഷം ഒന്നാം അധ്യായം 20-ാമത്തെ വാക്യത്തിൽ കാണുന്നു", "43.1.20"],
            ["യോഹന്നാന്റെ സുവിശേഷം രണ്ടാമത്തെ 10-ാമത്തെ വാക്യം", "43.2.10"],
            ["ഒന്നാം കൊരിന്ത്യർ പതിനൊന്നാം അധ്യായം 3-ാം വാക്യം", "46.11.3"]
        ],
        passage: [["9-ാം വാക്യത്തിൽ പറയുന്നു", "43.3.9"]]
    },
    Hindi: {
        names: ["उत्पत्ति", "भजन संहिता", "यूहन्ना", "1 कुरिन्थियों", "1 यूहन्ना", "प्रकाशित वाक्य"],
        said: [
            ["हम पढ़ेंगे यूहन्ना अध्याय 3 पद 16", "43.3.16"],
            ["यूहन्ना के तीसरे अध्याय की सोलहवीं आयत", "43.3.16"],
            ["पहला कुरिन्थियों 13 अध्याय 4 वचन", "46.13.4"],
            ["यूहन्ना के तीसरे यानी ३ अध्याय की १६ आयत", "43.3.16"],
            ["भजन संहिता 23 का 1 पद", "19.23.1"],
            ["1 कुरिन्थियों 13 अध्याय 4 वचन", "46.13.4"]
        ],
        passage: [["और पद 17 में लिखा है", "43.3.17"]]
    },
    Tamil: {
        names: ["ஆதியாகமம்", "சங்கீதம்", "யோவான்", "1 கொரிந்தியர்", "1 யோவான்", "வெளிப்படுத்தின விசேஷம்"],
        said: [
            ["யோவான் 3 ஆம் அதிகாரம் 16 ஆம் வசனம்", "43.3.16"],
            ["யோவான் மூன்றாம் அதிகாரம் பதினாறாம் வசனம்", "43.3.16"]
        ],
        passage: [["17 ஆம் வசனம்", "43.3.17"]]
    },
    Russian: {
        names: ["Бытие", "Псалтирь", "От Иоанна", "1-е Коринфянам", "1-е Иоанна", "Откровение"],
        said: [
            ["Евангелие от Иоанна 3 глава 16 стих", "43.3.16"],
            ["Евангелие от Иоанна, третья глава, 16 стих", "43.3.16"],
            ["откроем 1 Коринфянам 13 глава стихи с 4 по 7", "46.13.4-7"]
        ],
        passage: [["а в 17 стихе написано", "43.3.17"]]
    },
    Arabic: {
        names: ["التكوين", "المزامير", "يوحنا", "1 كورنثوس", "1 يوحنا", "الرؤيا"],
        said: [
            ["إنجيل يوحنا الإصحاح ٣ الآية ١٦", "43.3.16"],
            ["إنجيل يوحنا الإصحاح الثالث الآية ١٦", "43.3.16"],
            ["إِنْجِيلُ يُوحَنَّا 3 عدد 16", "43.3.16"]
        ],
        passage: [["في الآية ١٧", "43.3.17"]]
    },
    Korean: {
        names: ["창세기", "시편", "요한복음", "고린도전서", "요한일서", "요한계시록"],
        said: [
            ["요한복음 3장 16절을 보겠습니다", "43.3.16"],
            ["시편 이십삼편 일절", "19.23.1"],
            ["요한복음 삼장 십육절", "43.3.16"]
        ],
        passage: [["십칠절입니다", "43.3.17"]]
    },
    Chinese: {
        names: ["创世记", "诗篇", "约翰福音", "哥林多前书", "约翰一书", "启示录"],
        said: [
            ["请大家翻到约翰福音3章16节", "43.3.16"],
            ["我们来读约翰福音第三章第十六节", "43.3.16"],
            ["诗篇一百三十九篇十四节", "19.139.14"]
        ],
        passage: [["第十七节说", "43.3.17"]]
    },
    Japanese: {
        names: ["創世記", "詩篇", "ヨハネによる福音書", "コリント人への第一の手紙", "ヨハネの第一の手紙", "ヨハネの黙示録"],
        said: [["ヨハネによる福音書3章16節を読みます", "43.3.16"]]
    },
    Thai: {
        names: ["ปฐมกาล", "สดุดี", "ยอห์น", "1 โครินธ์", "1 ยอห์น", "วิวรณ์"],
        said: [["เปิดไปที่ยอห์นบทที่ 3 ข้อ 16", "43.3.16"]],
        passage: [["ข้อ 17", "43.3.17"]]
    },
    Greek: {
        names: ["Γένεσις", "Ψαλμοί", "Κατά Ιωάννην", "1 Κορινθίους", "1 Ιωάννου", "Αποκάλυψη"],
        said: [["Κατά Ιωάννην κεφάλαιο 3 εδάφιο 16", "43.3.16"]]
    },
    // names that \b did not end or begin, and a full stop after the number
    Spanish: {
        names: ["Génesis", "Salmos", "Juan", "1 Corintios", "1 Juan", "Éxodo"],
        said: [["vamos a Éxodo capítulo 20 versículo 3", "66.20.3"]]
    },
    German: {
        names: ["1. Mose", "Psalm", "Johannes", "1. Korinther", "1. Johannes", "Offenbarung"],
        said: [
            ["lesen wir 1. Mose 3 Vers 15", "1.3.15"],
            ["im ersten Brief, 1. Korinther 13, 4", "46.13.4"]
        ]
    }
}

describe("references in other languages", () => {
    for (const [language, { names, said, passage = [] }] of Object.entries(LANGUAGES)) {
        it(language, async () => {
            const detector = await bible(names)
            const find = (text: string, current = "") => {
                const found = detector.findReference(text, current)
                const at = found && detector.getPassage(found.content)
                return at && `${at.book}.${at.chapter}.${at.verse}${at.lastVerse > at.verse ? `-${at.lastVerse}` : ""}`
            }
            for (const [text, expected] of said) expect(find(text), text).toBe(expected)
            for (const [text, expected] of passage) expect(find(text, `${names[2]} 3:16`), text).toBe(expected)
            expect(find(names[2])).toBe(null)
        })
    }
    it("leaves ordinary numbers alone", async () => {
        const detector = await bible(LANGUAGES.Malayalam.names)
        for (const text of ["എനിക്ക് 3 മക്കളുണ്ട് 16 വയസ്സ്", "യോഹന്നാൻ എന്ന മനുഷ്യൻ ദൈവം അയച്ചിട്ട് വന്നു അവന് ഏകദേശം 30 വയസ്സ്", "10-ാം ക്ലാസ്സിൽ"]) expect(detector.findReference(text, "യോഹന്നാൻ 3:16"), text).toBe(null)
    })
    it("knows a name in old and new spelling, and as one word with what it is", async () => {
        const detector = await bible(["ഉല്പത്തി", "സങ്കീൎത്തനങ്ങൾ", "ലൂക്കൊസ്", "൧. കൊരിന്ത്യർ", "൧. യോഹന്നാൻ", "റോമർ"])
        const find = (text: string, current = "") => detector.findReference(text, current)?.content || null
        expect(find("ലൂക്കോസിന്റെ സുവിശേഷം രണ്ടാമത്തെയായും 10-ാമത്തെ വാക്യം നമുക്കൊന്ന് വായിക്കാം", "ഉല്പത്തി 1:20")).toBe("ലൂക്കൊസ് 2:10")
        expect(find("നമ്മൾ റോമാലേഖനം 6ന്റെ 22-ാമത്തെ വാക്യം", "ഉല്പത്തി 1:20")).toBe("റോമർ 6:22")
    })
    it("does not count a verse of one book in another, or take it for a chapter", async () => {
        const detector = await bible(LANGUAGES.Malayalam.names)
        const find = (text: string, current: string) => detector.findReference(text, current)?.content || null
        expect(find("യോഹന്നാൻ 3-ാം അധ്യായം 16-ാം വാക്യം", "ഉല്പത്തി 5:1")).toBe("യോഹന്നാൻ 3:16")
        expect(find("യോഹന്നാന്റെ സുവിശേഷം ഏതോ അധ്യായം 20-ാം വാക്യം", "ഉല്പത്തി 5:1")).toBe(null)
        expect(find("യോഹന്നാന്റെ സുവിശേഷം 20-ാം വാക്യം", "യോഹന്നാൻ 3:1")).toBe("യോഹന്നാൻ 3:20")
        expect(find("ഒന്നാം ക്ലാസ് മുതൽ രണ്ടാം തവണ", "യോഹന്നാൻ 3:1")).toBe(null)
    })
    it("counts to ten in every language it knows", () => {
        for (const line of ORDINAL_WORDS) {
            const script = scriptOf(line)!
            const sounds = line.split(" ").map((forms) => forms.split("/").map((form) => soundOf(form, script)))
            expect(sounds.length).toBeGreaterThanOrEqual(10)
            sounds.forEach((forms, i) => sounds.slice(0, i).forEach((others) => forms.forEach((form) => expect(others, line.split(" ")[i]).not.toContain(form))))
        }
    })
    it("knows a passage in a Bible that names its books differently", async () => {
        const [malayalam, english] = await Promise.all([bible(LANGUAGES.Malayalam.names), bible(["Genesis", "Psalms", "John", "1 Corinthians", "1 John", "Revelation"])])
        expect(english.getReference(malayalam.getPassage("൧. കൊരിന്ത്യർ 11:23-26")!)).toBe("1 Corinthians 11:23-26")
        expect(english.getReference({ book: 43, chapter: 30, verse: 1, lastVerse: 1 })).toBe(null)
    })
})
