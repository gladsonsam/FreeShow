import { describe, expect, it } from "vitest"
import { heardText, heardWords } from "./heardWords"
import { SongAdvisor, type AdvisorDocument, type LiveSong } from "./songAdvisor"

// Transcripts are what the recognizer really heard on 4 December 2026, when suggestions had to be switched off.
const shout = [
    "My Jesus, My Savior\nLord there is none like you\nAll of my days, I want to praise\nThe wonders of your mighty love",
    "My comfort, My shelter\nTower of refuge and strength\nLet every breath, all that I am\nNever cease to worship you",
    "Shout to the Lord all the earth let us sing\nPower and majesty praise to the King\nMountains bow down and the seas will roar\nAt the sound of your name",
    "I sing for joy at the work of your hands\nForever I'll love you forever I'll stand\nNothing compares to the promise I have in you"
]
const cornerstone = ["My hope is built on nothing less\nThan Jesus' blood and righteousness", "Christ alone, cornerstone\nWeak made strong in the Savior's love\nThrough the storm He is Lord\nLord of all"]
const filler: AdvisorDocument[] = Array.from({ length: 200 }, (_, i) => ({ id: `filler${i}`, title: `Filler ${i}`, text: `thank you Jesus we praise you Lord hallelujah we worship your holy name number${i} other${i} words${i}` }))
const library: AdvisorDocument[] = [
    { id: "shout", title: "Shout to the Lord", text: shout.join("\n"), used: 2 },
    {
        id: "copy",
        title: "My Jesus, My Saviour",
        text: shout.join("\n") + "\nShout to the Lord"
    },
    {
        id: "cornerstone",
        title: "Cornerstone",
        text: cornerstone.join("\n"),
        used: 1
    },
    {
        id: "thanks",
        title: "Thank you lord 2",
        text: "Thank you Lord thank you Lord we thank you Lord for all you have done"
    },
    ...filler
]
const live = (id: string, texts: string[], index = 0): LiveSong => ({ id, index, slides: texts.map((text, i) => ({ id: `${id}${i}`, layoutId: "main", index: i, text })) })
function sing(advisor: SongAdvisor, lines: string[], from = 0) {
    return lines.map((text, i) => advisor.receive({ text, startMs: from + i * 12000, endMs: from + (i + 1) * 12000 }))
}
const suggested = (advice: ReturnType<typeof sing>) => advice.flatMap((a) => (a.suggestion ? [a.suggestion.id] : []))
const VERSE = ["Lord there is none like You All of my days I want to praise", "The wonders of your mighty realm.", "My shelter, tower of refuge and strength Let every breath"]

describe("song advisor", () => {
    it("stays quiet about the song on screen, including copies under another title", () => {
        const advisor = new SongAdvisor(library, ["shout", "cornerstone"])
        advisor.setLive(live("shout", shout))
        expect(suggested(sing(advisor, VERSE))).toEqual([])
    })
    it("offers a song that isn't on screen once, preferring the copy this church uses", () => {
        const advisor = new SongAdvisor(library)
        expect(suggested(sing(advisor, [...VERSE, ...VERSE]))).toEqual(["shout"])
    })
    it("prefers tonight's version over a better matching copy", () => {
        const advisor = new SongAdvisor(
            library.map((doc) => ({ ...doc, used: 0 })),
            ["shout"]
        )
        expect(suggested(sing(advisor, VERSE))).toEqual(["shout"])
    })
    it("ignores prayer, sound descriptions and decoder loops", () => {
        const advisor = new SongAdvisor(library)
        const heard = ["(upbeat music)", "[INAUDIBLE] [INAUDIBLE] [INAUDIBLE]", "We thank you, Lord. We thank you, Lord. We thank you, Lord. We praise you Lord. Hallelujah.", "Thank you Jesus. Thank you Jesus. Thank you Jesus. We thank you Lord.", "♪ Who I love ♪ ♪ Who I love ♪ ♪ Who I love ♪ ♪ Who I love ♪"]
        expect(suggested(sing(advisor, heard))).toEqual([])
    })
    it("notices when the congregation moves on to another song", () => {
        const advisor = new SongAdvisor(library, ["shout", "cornerstone"])
        advisor.setLive(live("shout", shout, 3))
        const advice = sing(advisor, ["My hope is built on nothing less than Jesus' blood and righteousness", "Christ alone cornerstone weak made strong in the Savior's love"])
        expect(suggested(advice)).toEqual(["cornerstone"])
        expect(advice[1].predicted).toMatchObject({ showId: "cornerstone" })
    })
    it("doesn't bring back a song the operator just cleared or dismissed", () => {
        const cleared = new SongAdvisor(library)
        cleared.setLive(live("shout", shout))
        cleared.setLive(null)
        expect(suggested(sing(cleared, VERSE))).toEqual([])
        const dismissed = new SongAdvisor(library)
        dismissed.dismiss("shout")
        expect(suggested(sing(dismissed, VERSE, 3600000))).toEqual([])
    })
    it("still remembers what was handled after the microphone restarts", () => {
        const advisor = new SongAdvisor(library)
        expect(suggested(sing(advisor, VERSE, 3600000))).toEqual(["shout"])
        expect(suggested(sing(advisor, VERSE))).toEqual([])
        expect(suggested(sing(advisor, VERSE, 660000))).toEqual(["shout"])
    })
    it("follows the slides of the live song, even through misheard words", () => {
        const advisor = new SongAdvisor(library, ["shout"])
        advisor.setLive(live("shout", shout))
        const slides = sing(advisor, ["the wonders of your mighty light. My calm", "Oh that I am Never cease to worship You", "Mountains grow down and the seas will roll At the sound of your", "(music)"]).map((advice) => advice.predicted?.slideIndex)
        expect(slides).toEqual([1, 1, 2, 0])
    })
    it("keeps what it already dealt with when the library changes mid-song", () => {
        const advisor = new SongAdvisor(library)
        expect(suggested(sing(advisor, VERSE))).toEqual(["shout"])
        expect(suggested(sing(new SongAdvisor(library, [], advisor), VERSE, 36000))).toEqual([])
    })
})

describe("songs in a language that is compared by its sound", () => {
    // as it was sung, and as the recognizer wrote it on 27 December 2026
    const song = "ദൈവകൃപയിൽ ഞാൻ ആശ്രയിച്ച് അവൻ വഴികളെ ഞാൻ അറിഞ്ഞ് അനുഗമിച്ചിടും അവനുടെ ചുവടുകളെ ഇഹലോകമോ തരികില്ലൊരു സുഖവും മനഃശാന്തിയതും എന്റെ യേശുവിന്റെ തിരുസന്നിധിയിൽ എന്നും ആനന്ദം ഉണ്ടെനിക്ക്"
    const HEARD = ["ഇഹോ ലോകമോ തരികിലൊരു സുഖവും മനഃശാന്തിയും", "മനഃശാന്തിയും എന്റെ യേശുവിന്റെ തിരു സന്നിധിയിൽ എന്നും", "എന്റെ യേശുവിന്റെ തിരു സന്നിധിയിൽ എന്നും ആനന്ദം ഉണ്ടെനിക്ക്"]
    const songs = [...library, { id: "grace", title: "Daivakrupayil", text: song }]
    const hear = (advisor: SongAdvisor, from = 0) => HEARD.flatMap((text, i) => advisor.receiveSound({ text, endMs: from + i * 5000 })?.suggestion?.id || [])

    it("offers it once more than a phrase of it is heard, and only once", () => {
        const advisor = new SongAdvisor(songs)
        expect(advisor.receiveSound({ text: HEARD[0], endMs: 0 })?.reason).toBe("unconfirmed")
        expect(advisor.receiveSound({ text: HEARD[1], endMs: 2000 })?.suggestion).toBeNull()
        expect(advisor.receiveSound({ text: HEARD[2], endMs: 10000 })?.suggestion?.id).toBe("grace")
        expect(hear(advisor, 20000)).toEqual([])
    })
    it("waits while a passage is read that the song was made from", () => {
        const advisor = new SongAdvisor(songs)
        HEARD.forEach((text, i) => expect(advisor.receiveSound({ text, endMs: i * 9000, isReading: true })).toBeNull())
        expect(advisor.receiveSound({ text: HEARD[2], endMs: 27000 })?.suggestion).toBeNull()
        expect(advisor.receiveSound({ text: HEARD[1], endMs: 36000 })?.suggestion?.id).toBe("grace")
    })
    it("adds up a slow song, of which only a few letters are heard at a time", () => {
        // as it was sung, and as the recognizer wrote it on 11 December 2026
        const slow = "സാധുവെന്നെ കൈവിടാതെ നാഥനെന്നും നടത്തിടുന്നു അന്ത്യത്തോളം ചിറകടിയിൽ അവൻ കാത്തിടും ധരയിൽ ആപത്തിലും രോഗത്തിലും അവനാണെനിക്കഭയം"
        const sung = ["സാധൂയനെ കൈവിടാതെ നാടൻ", "നാടൻ നാടത്തേടുന്നു", "അന്ത്യത്തോളം ചീര ഗാടിയിൽ", "ആവൻ കാത്തിടും താരയെ", "അന്ത്യത്തോളം ചീര ഗാടിയിൽ ആവൻ കാത്തിടും താരൻ"]
        const advisor = new SongAdvisor([...songs, { id: "slow", title: "Sadhuvenne", text: slow }])
        expect(sung.flatMap((text, i) => advisor.receiveSound({ text, endMs: i * 9000 })?.suggestion?.id || [])).toEqual(["slow"])
    })
    it("stays quiet about the song on screen and about other talk", () => {
        const advisor = new SongAdvisor(songs)
        advisor.setLive(live("grace", [song]))
        expect(hear(advisor)).toEqual([])
        expect(new SongAdvisor(songs).receiveSound({ text: "ഇന്നത്തെ യോഗത്തിനു ശേഷം എല്ലാവർക്കും ഭക്ഷണം ഉണ്ടായിരിക്കും", endMs: 0 })).toBeNull()
    })
    it("knows songs that were added or changed since the library was read", () => {
        const before = new SongAdvisor(library)
        before.receiveSound({ text: HEARD[0], endMs: 0 })
        expect(hear(new SongAdvisor(songs, [], before))).toEqual(["grace"])
        const changed = new SongAdvisor(songs)
        changed.receiveSound({ text: HEARD[0], endMs: 0 })
        expect(hear(new SongAdvisor([...library, { id: "grace", title: "", text: "മറ്റൊരു പാട്ട് ".repeat(9) }], [], changed))).toEqual([])
    })
    it("does not take the other recognizer's clock, a little behind, for a restart", () => {
        const advisor = new SongAdvisor(songs)
        advisor.receiveSound({ text: HEARD[0], endMs: 103000 })
        advisor.receive({ text: "some other words here", endMs: 101000 })
        expect(advisor.receiveSound({ text: HEARD[2], endMs: 112000 })?.reason).toBe("suggested")
    })
})

describe("heard words", () => {
    it("drops bracketed sound labels in any script and keeps real refrains", () => {
        expect(heardWords("(music) [സംഗീതം] （音楽） ♪ I sing ♪")).toEqual(["i", "sing"])
        expect(heardWords("holy holy holy holy holy is the Lamb")).toEqual(["holy", "holy", "is", "the", "lamb"])
    })
    it("leaves nothing of a window of labels for the scripture search, and keeps speech readable", () => {
        expect(heardText("[Music] (music) [MUSIC PLAYING] (upbeat music) ♪ ♪")).toBe("")
        expect(heardText("Praise the Lord. Praise the Lord. Praise the Lord. Praise the Lord. Turn to John 3:16.")).toBe("Praise the Lord. Praise the Lord. Turn to John 3:16.")
    })
})
