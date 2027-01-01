import { getActiveLyricsOutput } from "../../audio/lyrics/activeOutput"
import { songRecognitionController } from "../../audio/lyrics/songRecognitionController"
import { videoPlaybackPriority } from "../../audio/playbackPriority"
import { get, type Unsubscriber } from "svelte/store"
import { uid } from "uid"
import type { AiSuggestion, MatchResult } from "../../../types/ai/Ai"
import type { ConfidenceLevels } from "../../../types/ai/AiSettings"
import { startScripture } from "../../components/actions/apiHelper"
import { keysToID } from "../../components/helpers/array"
import { getFirstActiveOutput } from "../../components/helpers/output"
import { setActiveScripture } from "../../converters/bible"
import { ai, aiSmartAction, aiSuggestions, categories, drawerTabsData, outputs, scriptures, shows } from "../../stores"
import { logTrainingEvent } from "../../training/events"
import { newToast } from "../../utils/common"
import { getLLMManager } from "../llm/llmManager"
import { scriptOf } from "../text/sound"
import { BibleCacheManager, type BibleSearch, type SoundQuote } from "../scripture/BibleCacheManager"
import { detectBibleVersion } from "../scripture/BibleVersionDetector"
import type { Passage, Reading } from "../scripture/BibleSearchDetector"
import { isReferenceWithin } from "../scripture/references"
import { sendMain } from "../../IPC/main"
import { Main } from "../../../types/IPC/Main"

type ActiveBible = { id: string; bible: BibleSearch }

export class AiManager {
    static cancelDetection() {
        this.latestSearchId++
    }

    private static lastMatch: number = 0
    private static MAX_LLM_REQUEST_AFTER_MATCH = 5000
    private static latestSearchId: number = 0

    static async processSTTChunk(chunk: { chunkWithOverlap: string; newWordsCount: number; confidence?: number }) {
        if (get(videoPlaybackPriority)) return
        this.triggerBackgroundPreload()

        const searchId = ++this.latestSearchId
        const isCancelled = () => searchId !== this.latestSearchId || get(videoPlaybackPriority)

        const stringMatch = await this.stringDetection(chunk.chunkWithOverlap, isCancelled)
        if (isCancelled()) return

        if (stringMatch) {
            this.newMatch(stringMatch)
            this.lastMatch = Date.now()
            return
        }

        if (this.lastMatch && Date.now() - this.lastMatch < this.MAX_LLM_REQUEST_AFTER_MATCH) return

        const llmManager = getLLMManager()
        if (!llmManager) return

        // only report to LLM if nothing is auto detected
        const llmMatch = await llmManager.detectMatch(chunk)
        if (isCancelled()) return
        if (llmMatch) {
            this.newMatch(llmMatch)
            this.lastMatch = Date.now()
        }
    }

    private static LATEST_WORDS = 16

    // Only looks for a spoken reference and for reading on in the same chapter, which is quick
    // enough to do at every word.
    static async findReference(text: string) {
        if (get(videoPlaybackPriority)) return
        this.triggerBackgroundPreload()

        const bibles = await this.getActiveBibles()
        if (get(videoPlaybackPriority)) return
        if (bibles.some(({ bible }) => bible.isReferenceBegun(text))) sendMain(Main.AI_LISTEN_CLOSELY)

        const match = this.referenceDetection(bibles, text.split(" ").slice(-this.LATEST_WORDS).join(" "))
        if (match && !this.isKnown(match, bibles)) this.newMatch(match)
    }

    private static referenceDetection(bibles: ActiveBible[], text: string): MatchResult | null {
        const passage = this.getPassage()
        for (const { id, bible } of bibles) {
            const match = bible.findReference(text, passage)
            if (!match) continue
            if (this.isNewlySpoken(match) && !this.isOnScreen(match, bible)) return { ...match, scriptureTranslation: id }
            break
        }
        if (this.isSongOnScreen()) return null

        return this.findVerseBeingRead(bibles, text)
    }

    private static NEXT_VERSE_WORDS = 8 // the operator needs a moment
    private static READING_MS = 8000
    private static readAt = -Infinity
    private static findVerseBeingRead(bibles: ActiveBible[], text: string): MatchResult | null {
        const passage = this.getPassage()
        // often read from another Bible than the one on screen
        const readings = this.readyBibles.map((bible) => bible.findReading(text, passage)).filter((reading): reading is Reading => !!reading)
        if (!readings.length) return null
        const { verse, left } = readings.reduce((a, b) => (b.weight > a.weight ? b : a))
        this.readAt = Date.now()

        for (const { id, bible } of bibles) {
            const isEnding = bible.isSameChapter(passage, this.onScreen) && bible.isLastVerse(verse, this.onScreen) && !this.isAllAskedFor(bible) && left <= (this.isReadingOn(bible) ? this.NEXT_VERSE_WORDS : 1)
            const match = (isEnding && bible.getVerse(passage, verse + 1)) || bible.getVerse(passage, verse)
            if (match) return { ...match, scriptureTranslation: id }
        }
        return null
    }
    // Verse after verse is shown, or several were asked for.
    private static isReadingOn(bible: BibleSearch): boolean {
        return bible.isSameChapter(this.onScreen, this.shownBefore) || !!this.getNextAskedFor(bible)
    }
    // After "read from 25 to 30", showing 25 is followed by 26.
    private static getNextAskedFor(bible: BibleSearch): MatchResult | null {
        const next = bible.getNextVerse(this.onScreen)
        return next && bible.isWithin(next.content, this.spokenPassage.content) ? next : null
    }
    // After "read from 25 to 30", 30 is the end.
    private static isAllAskedFor(bible: BibleSearch): boolean {
        const asked = this.spokenPassage.content
        return asked.includes("-") && bible.isWithin(this.onScreen, asked) && !this.getNextAskedFor(bible)
    }
    private static async suggestNextAskedFor() {
        for (const { id, bible } of await this.getActiveBibles()) {
            const next = this.getNextAskedFor(bible)
            if (next) return this.newMatch({ ...next, scriptureTranslation: id })
        }
    }

    /////

    // "Verse 4" and a verse read out belong to the passage at hand: the one shown or spoken of last.
    private static PASSAGE_AGE_MS = 10 * 60 * 1000
    private static shownPassage = { content: "", at: -Infinity }
    private static spokenPassage = { content: "", at: -Infinity }
    private static onScreen = ""
    private static shownBefore = ""
    private static watchPassage() {
        outputs.subscribe((data) => {
            const content = String(getActiveLyricsOutput(data)?.slide?.customDynamicValues?.scripture_reference_full || "")
            if (content === this.onScreen) return
            this.shownPassage = { content: content || this.onScreen, at: Date.now() }
            if (this.onScreen) this.shownBefore = this.onScreen
            this.onScreen = content
            for (const offered of this.offers.keys()) if (offered.split(":")[0] === content.split(":")[0]) this.offers.delete(offered)
            if (content) void this.suggestNextAskedFor()
        })
    }
    // The same words are heard again and again, a little differently each time, until enough others follow.
    private static SPOKEN_MS = 20000
    private static VERSE_CONFIDENCE = 80 // only a chapter was said if less
    private static spoken = new Map<string, number>()
    private static isNewlySpoken({ content, confidence }: MatchResult): boolean {
        const now = Date.now()
        for (const [reference, at] of this.spoken) if (now - at > this.SPOKEN_MS) this.spoken.delete(reference)
        const chapter = (reference: string) => reference.split(":")[0]
        const isChapter = confidence < this.VERSE_CONFIDENCE // "John 3" is what is left of "John 3 verse 16"
        const wasSaid = this.spoken.has(content) || (isChapter && [...this.spoken.keys()].some((reference) => chapter(reference) === chapter(content)))
        this.spoken.set(content, now)
        if (!wasSaid) this.spokenPassage = { content, at: now }
        return !wasSaid
    }
    private static getPassage(): string {
        const shown = this.shownPassage
        const spoken = this.spokenPassage
        const latest = spoken.at > shown.at ? spoken : shown
        const isRecent = latest.content === this.onScreen || Date.now() - latest.at < this.PASSAGE_AGE_MS
        return isRecent ? latest.content : this.onScreen
    }
    private static isOnScreen(match: MatchResult, bible: BibleSearch): boolean {
        return !!this.onScreen && bible.isWithin(match.content, this.onScreen)
    }
    // The operator can be ahead of the reader, who is still at the end of the verse before.
    private static AHEAD_MS = 6000
    private static isKnown(match: MatchResult, bibles: ActiveBible[]): boolean {
        const isAhead = match.scriptureMatchType === "content" && !!this.shownBefore && Date.now() - this.shownPassage.at < this.AHEAD_MS
        return bibles.some(({ bible }) => this.isOnScreen(match, bible) || (isAhead && bible.isWithin(match.content, this.shownBefore)))
    }

    /////

    private static async stringDetection(textChunk: string, isCancelled?: () => boolean) {
        const scriptureMatch = await this.globalBibleDetection(textChunk, isCancelled)
        if (scriptureMatch) return scriptureMatch

        const scriptureVersionMatch = await detectBibleVersion(textChunk, isCancelled)
        if (scriptureVersionMatch) return scriptureVersionMatch

        return null
    }

    private static readyBibles: BibleSearch[] = []
    private static isPreloadStarted: boolean = false
    /** Has the Bibles ready before the first reference is said. */
    static prepare() {
        this.triggerBackgroundPreload()
    }
    private static triggerBackgroundPreload() {
        if (this.isPreloadStarted) return

        // load scriptures
        const localScriptureIds = this.getLocalScriptureIds()
        if (!localScriptureIds.length) return
        this.isPreloadStarted = true
        this.watchPassage()
        const active = this.getActiveBibleIds()
        BibleCacheManager.preloadAllInBackground([...active, ...localScriptureIds.filter((id) => !active.includes(id))], (bible) => this.readyBibles.push(bible))
    }

    /** What the local Bibles are written in, once all of them are ready. */
    static getBibleScripts(): string[] | null {
        if (!this.isPreloadStarted || this.readyBibles.length < this.getLocalScriptureIds().length) return null
        return this.readyBibles.map(({ script }) => script)
    }

    private static getLocalScriptureIds() {
        return keysToID(get(scriptures))
            .filter((a) => !a.api && !a.collection)
            .map((a) => a.id)
    }

    private static scriptureAlerted: boolean = false
    private static async globalBibleDetection(textChunk: string, isCancelled?: () => boolean) {
        if (!get(drawerTabsData)?.scripture?.activeSubTab) return null

        const activeBibleIds = this.getActiveBibleIds()
        if (!activeBibleIds.length) {
            if (!this.scriptureAlerted && !get(ai).quiet) newToast("Please use a local Bible instead of an API Bible for the auto detection!")
            this.scriptureAlerted = true
            return null
        }

        const bibles = await this.getActiveBibles()
        if (isCancelled?.()) return null

        // reference type matches stays on the active scripture
        const reference = this.referenceDetection(bibles, textChunk)
        if (reference) return this.isKnown(reference, bibles) ? null : reference

        // Verses quote each other: what is read from the passage at hand is not looked for elsewhere.
        if (Date.now() - this.readAt < this.READING_MS) return null

        // Lyrics quote the Bible all the time. While a song is up, only an explicit reference counts.
        if (this.isSongOnScreen()) return null

        // Collections have no verse data of their own. Search their local members
        // while keeping the selected collection for bilingual presentation.
        const quote = await this.findBySound(bibles, textChunk, isCancelled)
        if (quote) return this.isKnown(quote, bibles) ? null : quote
        const match = await this.findQuote(bibles, textChunk, isCancelled)
        if (!match || match.confidence >= this.CLEAR_QUOTE) return match

        // Non-blocking scan: another translation may have the very words
        const otherIds = this.getLocalScriptureIds().filter((id) => !activeBibleIds.includes(id))
        void this.loadBibles(otherIds)
            .then((others) => this.findQuote(others, textChunk, isCancelled))
            .then((other) => {
                if (other && other.content !== match.content && other.confidence > match.confidence) this.newMatch({ ...other, scriptureIsNewTranslation: true })
            })

        return match
    }

    /////

    // Languages that are written in many ways, or without spaces, are compared by sound.
    private static async findBySound(bibles: ActiveBible[], text: string, isCancelled?: () => boolean) {
        const script = scriptOf(text)?.name
        if (!script || script === "latin") return null
        return this.findSoundQuote(bibles, this.getBiblesIn(script, text), text, isCancelled)
    }

    private static latestSaidId = 0
    /** What a second model heard in the last seconds, in a language that the first does not know. */
    static async said(text: string) {
        if (!text || get(videoPlaybackPriority)) return
        this.triggerBackgroundPreload()

        const id = ++this.latestSaidId
        const isCancelled = () => id !== this.latestSaidId || get(videoPlaybackPriority)
        const bibles = await this.getActiveBibles()
        const spoken = this.getBiblesIn(scriptOf(text)?.name, text)
        if (isCancelled() || !bibles.length) return

        const match = this.findSaidReference(bibles, spoken, text) || (this.isSongOnScreen() ? null : await this.findSoundQuote(bibles, spoken, text, isCancelled))
        if (match && !this.isKnown(match, bibles)) this.newMatch(match)
    }

    private static MAX_SPOKEN_BIBLES = 2
    private static knownWords = new Map<BibleSearch, number>()
    // Scripts are shared by many languages: the Bible in the one that is spoken has most of its words.
    private static getBiblesIn(script: string | undefined, text: string): BibleSearch[] {
        const bibles = this.readyBibles.filter((bible) => bible.script === script)
        if (bibles.length <= this.MAX_SPOKEN_BIBLES) return bibles
        const known = (bible: BibleSearch) => this.knownWords.get(bible) || 0
        for (const bible of bibles) this.knownWords.set(bible, known(bible) * 0.95 + bible.countKnownWords(text))
        return bibles.sort((a, b) => known(b) - known(a)).slice(0, this.MAX_SPOKEN_BIBLES)
    }

    private static getPlace(reference: string): Passage | null {
        for (const bible of this.readyBibles) {
            const passage = bible.getPassage(reference)
            if (passage) return passage
        }
        return null
    }
    // In the words of the Bible on screen.
    private static getMatchAt(bibles: ActiveBible[], place: Passage, confidence: number): MatchResult | null {
        for (const { id, bible } of bibles) {
            const content = bible.getReference(place)
            if (!content) continue
            const verses = Array.from({ length: place.lastVerse - place.verse + 1 }, (_, i) => place.verse + i)
            return {
                type: "scripture",
                content,
                confidence,
                scriptureTranslation: id,
                scripturePlace: `${place.book}.${place.chapter}.${verses.join(",")}`
            }
        }
        return null
    }

    private static findSaidReference(bibles: ActiveBible[], spoken: BibleSearch[], text: string): MatchResult | null {
        const passage = this.getPlace(this.getPassage())
        for (const bible of spoken) {
            const found = bible.findSpokenReference(text, (passage && bible.getReference(passage)) || "")
            const place = found && bible.getPassage(found.content)
            const match = place && this.getMatchAt(bibles, place, found.confidence)
            if (match && this.isNewlySpoken(match)) return match
        }
        return null
    }

    private static NEXT_VERSE_LETTERS = 30
    private static VERSE_END_LETTERS = 6
    private static async findSoundQuote(bibles: ActiveBible[], spoken: BibleSearch[], text: string, isCancelled?: () => boolean): Promise<MatchResult | null> {
        const passage = this.getPlace(this.getPassage()) || undefined
        const quotes = await Promise.all(spoken.map((bible) => bible.findSound(text, passage)))
        if (isCancelled?.() || this.isSongOnScreen()) return null
        const quote = quotes.filter((found): found is SoundQuote => !!found).sort((a, b) => b.score - a.score)[0]
        if (!quote) return null
        this.readAt = Date.now()
        songRecognitionController.setReading()

        const match = this.getMatchAt(bibles, quote, Math.min(95, Math.round(60 + quote.score / 2)))
        const bible = bibles.find(({ id }) => id === match?.scriptureTranslation)?.bible
        if (!match || !bible) return null
        const isEnding = bible.isWithin(match.content, this.onScreen) && bible.isLastVerse(quote.lastVerse, this.onScreen) && !this.isAllAskedFor(bible) && quote.left <= (this.isReadingOn(bible) ? this.NEXT_VERSE_LETTERS : this.VERSE_END_LETTERS)
        const next = isEnding && this.getMatchAt(bibles, { ...quote, verse: quote.lastVerse + 1, lastVerse: quote.lastVerse + 1 }, match.confidence)
        return { ...(next || match), scriptureMatchType: "content" }
    }

    /////

    private static CLEAR_QUOTE = 80
    private static async findQuote(bibles: ActiveBible[], text: string, isCancelled?: () => boolean): Promise<MatchResult | null> {
        const passage = this.getPassage()
        const matches = await Promise.all(
            bibles.map(async ({ id, bible }) => {
                const match = await bible.findQuote(text, passage, isCancelled)
                // what is read from the passage at hand was noticed already
                return match && !this.isOnScreen(match, bible) && !bible.isSameChapter(match.content, passage) ? { ...match, scriptureTranslation: id } : null
            })
        )
        if (isCancelled?.() || this.isSongOnScreen()) return null // one may have been put up during the search
        return matches.filter((match): match is Exclude<typeof match, null> => !!match).sort((a, b) => b.confidence - a.confidence)[0] || null
    }

    private static getActiveBibles() {
        return this.loadBibles(this.getActiveBibleIds())
    }
    private static async loadBibles(ids: string[]): Promise<ActiveBible[]> {
        const bibles = await Promise.all(ids.map(async (id) => ({ id, bible: await BibleCacheManager.getCache(id) })))
        return bibles.filter((data): data is ActiveBible => !!data.bible)
    }

    private static getActiveBibleIds(): string[] {
        const activeBibleId = get(drawerTabsData)?.scripture?.activeSubTab
        if (!activeBibleId) return []

        const localIds = new Set(this.getLocalScriptureIds())
        return [...new Set<string>(get(scriptures)[activeBibleId]?.collection?.versions || [activeBibleId])].filter((id) => localIds.has(id))
    }

    private static isSongOnScreen() {
        const slide = getActiveLyricsOutput(get(outputs))?.slide
        const category = slide?.id ? get(shows)[slide.id]?.category || "" : ""
        return category === "song" || get(categories)[category]?.icon === "song"
    }

    /////

    static newMatch(match: MatchResult) {
        if (match.type === "empty" || !match.content) return

        if (match.type !== "scripture" && match.type !== "scripture_version") return // WIP only scripture is implemented
        if (this.isStillSaid(match) || this.isPassedUp(match)) return

        let suggestionDraft: any = {
            id: uid(5),
            timestamp: Date.now(),
            content: match.content,
            confidence: match.confidence
        }
        if (match.scriptureIsNewTranslation) suggestionDraft.scriptureTranslation = match.scriptureTranslation

        const { type, content, confidence, scriptureMatchType, scriptureTranslation } = match
        logTrainingEvent("scripture_suggestion", {
            type,
            content,
            confidence,
            scriptureMatchType,
            scriptureTranslation,
            visible: !get(ai).quiet
        })
        if (get(ai).quiet) return

        const trigger = () => this.triggerMatchAction(match)

        if (this.shouldAutoPlay(match)) {
            const suggestion = { ...suggestionDraft, action: "presented" }
            this.addSuggestion(suggestion)

            console.info(`Auto-playing ${match.type}:`, match.content)
            trigger()
            return
        }

        if (match.type === "scripture_version") {
            const suggestion = { ...suggestionDraft, action: "open_scripture", trigger }
            this.addSuggestion(suggestion)
            return
        }

        const suggestion = { ...suggestionDraft, action: "present", trigger }
        this.addSuggestion(suggestion)
    }

    // The same words are searched again while more is said. That is not a new suggestion, also
    // when the operator has dismissed it meanwhile.
    private static STILL_SAID_MS = 10000
    private static lastSaid = new Map<string, { at: number; confidence: number }>()
    private static isStillSaid(match: MatchResult): boolean {
        const key = `${match.type} ${match.scriptureIsNewTranslation ? match.scriptureTranslation : ""} ${match.content}`
        const now = Date.now()

        // Repeating "John 3 verse 16" begins with "John 3", which must not take its place.
        const chapter = key.split(":")[0]
        const isRepeat = [...this.lastSaid].some(([other, { at, confidence }]) => other !== key && other.split(":")[0] === chapter && now - at < this.STILL_SAID_MS && confidence > match.confidence)
        if (isRepeat && match.confidence < this.VERSE_CONFIDENCE) return true

        const last = this.lastSaid.get(key)
        const isStillSaid = !!last && now - last.at < this.STILL_SAID_MS
        this.lastSaid.set(key, { at: now, confidence: Math.max(match.confidence, isStillSaid ? last.confidence : 0) })
        return isStillSaid && (match.confidence <= last.confidence || match.scriptureMatchType === "content")
    }

    // A model that does not know the language writes the same few sentences, and they can sound like
    // a verse. One that was offered and not wanted has to be asked for by its reference.
    private static MAX_OFFERS = 2
    private static OFFERED_AGAIN_MS = 2 * 60 * 1000 // later it is being read again
    private static offers = new Map<string, { count: number; at: number }>()
    private static isPassedUp({ content, scriptureMatchType }: MatchResult): boolean {
        const now = Date.now()
        const last = this.offers.get(content)
        const count = last && now - last.at < this.OFFERED_AGAIN_MS ? last.count : 0
        if (scriptureMatchType !== "content") {
            this.offers.delete(content)
            return false
        }
        this.offers.set(content, { count: count + 1, at: now })
        return count >= this.MAX_OFFERS
    }

    private static alreadySuggested(match: MatchResult): boolean {
        // get suggested, but remove any suggestions that have lower confidence than the current match
        const suggested = get(aiSuggestions)
            .filter((a) => a.content !== match.content || a.confidence >= match.confidence)
            .filter((a) => !isReferenceWithin(match.content, a.content))
            .map((item) => item.content)

        return suggested.includes(match.content)
    }

    private static MAX_AUTO_PLAY_INTERVAL = 30000
    private static shouldAutoPlay(match: MatchResult): boolean {
        if (match.confidence <= 95 && this.alreadySuggested(match)) return false

        if (match.type === "scripture_version") return false
        if (match.type !== "scripture") return false // WIP currently only auto-plays scripture matches

        if (match.type === "scripture" && match.scriptureIsNewTranslation) return false

        // never auto-play low confidence matches
        if (match.confidence <= 50) return false

        const now = Date.now()
        // skip if the output was manually updated recently
        if (this.lastOutputUpdate && now - this.lastOutputUpdate < this.MAX_AUTO_PLAY_INTERVAL) return false

        const confidence = get(ai)[match.type]?.confidence || "ask"
        if (confidence === "ask") return false

        const autoPlay = match.confidence > this.getConfidenceScore(confidence)
        if (autoPlay) this.listenToOutput()
        return autoPlay
    }

    private static getConfidenceScore(confidence: ConfidenceLevels): number {
        if (confidence === "highest") return 95
        if (confidence === "high") return 75
        if (confidence === "medium") return 50
        return 100
    }

    private static triggerMatchAction(match: MatchResult) {
        if (match.type === "scripture_version") {
            if (match.scriptureTranslation) setActiveScripture(match.scriptureTranslation)
        } else if (match.type === "scripture") {
            startScripture({ reference: match.scripturePlace || match.content })
            this.outputUpdate()
        }
    }

    private static outputUpdate() {
        setTimeout(() => {
            // reset output updates when not "manually" played
            this.lastOutputUpdate = 0
        }, 500)
    }

    /////

    private static smartActionTimer: NodeJS.Timeout | null = null
    private static SMART_ACTION_DURATION = 30 * 1000 // 30 seconds
    private static setSmartAction(content: AiSuggestion) {
        aiSmartAction.set(content)

        const TIMEOUT = content.action === "presented" ? 4000 : this.SMART_ACTION_DURATION

        if (this.smartActionTimer) {
            clearTimeout(this.smartActionTimer)
            this.smartActionTimer = null
        }
        this.smartActionTimer = setTimeout(() => {
            this.smartActionTimer = null
            aiSmartAction.update((a) => (a?.id === content.id ? null : a))
        }, TIMEOUT)
    }

    private static SUGGESTION_MAX_AGE = 5 * 60 * 1000 // 5 minutes
    private static SUGGESTION_LIMIT = 15
    private static addSuggestion(content: AiSuggestion) {
        this.setSmartAction(content)

        aiSuggestions.update((list) => {
            const now = Date.now()

            // remove timed out suggestions
            let active = list.filter((a) => now - a.timestamp < this.SUGGESTION_MAX_AGE)

            // remove duplicate suggestions
            active = active.filter((a) => a.id !== content.id && a.content !== content.content)

            // "John 3" and a moment later "verse 16" is one reference, "Psalm 120" and then "121" too
            const book = (reference: string) => reference.replace(/\s*\d+:.*$/, "")
            active = active.filter((a) => now - a.timestamp > 2000 || book(a.content) !== book(content.content))

            return [content, ...active].slice(0, this.SUGGESTION_LIMIT)
        })
    }

    /////

    private static lastOutputUpdate = 0
    private static outputListener: Unsubscriber | null = null
    private static listenToOutput() {
        if (this.outputListener) return

        let initialized = false
        setTimeout(() => (initialized = true), 1000)

        let previousOutput = ""
        this.outputListener = outputs.subscribe(() => {
            const firstOutput = getFirstActiveOutput()
            const slide = firstOutput?.out?.slide || null

            const slideKey = JSON.stringify(slide)
            if (slideKey === JSON.stringify(previousOutput)) return
            previousOutput = slideKey

            if (initialized) this.lastOutputUpdate = Date.now()
        })
    }
}

videoPlaybackPriority.subscribe((playing) => {
    if (playing) AiManager.cancelDetection()
})
