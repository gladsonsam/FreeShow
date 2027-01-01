import { describe, expect, it } from "vitest"
import { SoundSearch } from "./SoundSearch"
import { scriptOf, soundOf } from "./sound"
import { bookKey, plainText } from "./words"

const sameSound = (a: string, b: string) => expect(soundOf(a, scriptOf(a)!)).toBe(soundOf(b, scriptOf(b)!))

describe("words of any language", () => {
    it("keeps the vowels that are written as marks, and leaves out the ones that are optional", () => {
        expect(plainText("की")).not.toBe(plainText("के"))
        expect(plainText("കീ")).not.toBe(plainText("കെ"))
        expect(plainText("בְּרֵאשִׁית")).toBe(plainText("בראשית"))
        expect(plainText("فِي البَدْءِ")).toBe(plainText("في البدء"))
        expect(plainText("éxodo")).toBe(plainText("Éxodo"))
    })
    it("reads the numbers of every script", () => {
        expect(plainText("३:१६ ٣:١٦ ൩:൧൬")).toBe("3:16 3:16 3:16")
        expect(["1. Mose", "1 Mose", "1Mose"].map(bookKey)).toEqual(["1 mose", "1 mose", "1 mose"])
        expect(bookKey("१ शमूएल")).toBe("1 शमूएल")
    })
    it("hears two spellings as one", () => {
        sameSound("അവന്‍", "അവൻ") // old and new letters of Malayalam
        sameSound("അതതിന്റെ സമയത്തു", "അതതിന്റെ സമയത്ത്")
        sameSound("हिंदी", "हिन्दी".replace("न्", ""))
        sameSound("Gebäude Straße", "gebaude strasse")
        sameSound("ёлка", "елка")
    })
})

// Ordinary sentences, each a text of its own, in scripts with and without spaces.
const TEXTS: Record<string, string[]> = {
    malayalam: ["ആദിയിൽ ദൈവം ആകാശവും ഭൂമിയും സൃഷ്ടിച്ചു", "യഹോവ എന്റെ ഇടയനാകുന്നു എനിക്കു മുട്ടുണ്ടാകയില്ല", "സ്നേഹം ദീർഘമായി ക്ഷമിക്കയും ദയ കാണിക്കയും ചെയ്യുന്നു"],
    hindi: ["आदि में परमेश्वर ने आकाश और पृथ्वी की सृष्टि की", "यहोवा मेरा चरवाहा है मुझे कुछ घटी न होगी", "प्रेम धीरजवन्त है और कृपाल है प्रेम डाह नहीं करता"],
    russian: ["В начале сотворил Бог небо и землю Земля же была безвидна и пуста", "Господь Пастырь мой я ни в чем не буду нуждаться", "Любовь долготерпит милосердствует любовь не завидует"],
    chinese: ["起初神创造天地地是空虚混沌渊面黑暗", "耶和华是我的牧者我必不致缺乏他使我躺卧在青草地上", "爱是恒久忍耐又有恩慈爱是不嫉妒爱是不自夸不张狂"],
    thai: ["ในปฐมกาลพระเจ้าทรงเนรมิตสร้างฟ้าและแผ่นดิน", "พระเยโฮวาห์ทรงเลี้ยงดูข้าพเจ้าดุจเลี้ยงแกะ ข้าพเจ้าจะไม่ขัดสน", "ความรักนั้นก็อดทนนานและกระทำคุณให้"],
    korean: ["태초에 하나님이 천지를 창조하시니라 땅이 혼돈하고 공허하며", "여호와는 나의 목자시니 내게 부족함이 없으리로다", "사랑은 오래 참고 사랑은 온유하며 시기하지 아니하며"],
    amharic: ["በመጀመሪያ እግዚአብሔር ሰማይንና ምድርን ፈጠረ", "እግዚአብሔር እረኛዬ ነው የሚያሳጣኝም የለም", "ፍቅር ይታገሣል ቸርነትንም ያደርጋል ፍቅር አይቀናም"]
}

describe("finding a text by its sound", () => {
    for (const [language, texts] of Object.entries(TEXTS)) {
        it(`finds what is read in ${language}, with words run together and a letter missed`, () => {
            const search = new SoundSearch(texts.map((text) => ({ parts: [text] })))
            texts.forEach((text, i) => {
                const letters = [...text]
                letters.splice(Math.floor(letters.length / 2), 1)
                expect(search.find(letters.join("").replace(/ /g, (_, at) => (at % 2 ? " " : "")))?.text).toBe(i)
            })
        })
    }
    it("knows which part is read, how much of it is left, and that it goes on into the next", () => {
        const [first, second, third] = TEXTS.malayalam
        const search = new SoundSearch([{ parts: [first, second, third] }])
        expect(search.find(second)).toMatchObject({ text: 0, part: 1, left: 0 })
        expect(search.find(`${first} ${second.slice(0, 28)}`)!.left).toBeGreaterThan(8)
        expect(search.find(`${first} ${second}`)).toMatchObject({ part: 1, left: 0 })
    })
    it("finds nothing in other talk, in too little of it, or in another script", () => {
        const search = new SoundSearch(TEXTS.malayalam.map((text) => ({ parts: [text] })))
        expect(search.find("ഇന്നത്തെ യോഗത്തിനു ശേഷം എല്ലാവർക്കും ഭക്ഷണം ഉണ്ടായിരിക്കും")).toBeNull()
        expect(search.find("യഹോവ എന്റെ")).toBeNull()
        expect(search.find("The Lord is my shepherd, I shall not want")).toBeNull()
        expect(new SoundSearch([]).find("യഹോവ")).toBeNull()
    })
})
