import { getActiveLyricsOutput } from "../../audio/lyrics/activeOutput"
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
import { BibleCacheManager } from "../scripture/BibleCacheManager"
import { detectBibleVersion } from "../scripture/BibleVersionDetector"
import { isReferenceWithin } from "../scripture/references"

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

    // Only looks for a spoken book and chapter, which is quick enough to do at every word.
    static async findReference(text: string) {
        if (get(videoPlaybackPriority)) return
        this.triggerBackgroundPreload()

        for (const id of this.getActiveBibleIds()) {
            const match = await this.bibleDetection(id, text, () => get(videoPlaybackPriority), true)
            if (match) return this.newMatch(match)
        }
    }

    private static async stringDetection(textChunk: string, isCancelled?: () => boolean) {
        const scriptureMatch = await this.globalBibleDetection(textChunk, isCancelled)
        if (scriptureMatch) return scriptureMatch

        const scriptureVersionMatch = await detectBibleVersion(textChunk, isCancelled)
        if (scriptureVersionMatch) return scriptureVersionMatch

        return null
    }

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
        const active = this.getActiveBibleIds()
        BibleCacheManager.preloadAllInBackground([...active, ...localScriptureIds.filter((id) => !active.includes(id))])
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

        // Lyrics quote the Bible all the time. While a song is up, only an explicit reference counts.
        const referencesOnly = this.isSongOnScreen()

        // Collections have no verse data of their own. Search their local members
        // while keeping the selected collection for bilingual presentation.
        const matches = (await Promise.all(activeBibleIds.map((id) => this.bibleDetection(id, textChunk, isCancelled, referencesOnly)))).filter((match): match is MatchResult => !!match)
        if (isCancelled?.()) return null
        const match = matches.find((candidate) => candidate.scriptureMatchType !== "content") || matches.sort((a, b) => (b.confidence || 0) - (a.confidence || 0))[0]
        if (!match) return null

        // reference type matches stays on the active scripture
        if (match.scriptureMatchType !== "content") return match

        if (this.isSongOnScreen()) return null // one may have been put up during the search

        let highestConfidence = match.confidence || 0

        // Non-blocking concurrent scan
        Promise.all(
            this.getLocalScriptureIds().map(async (id) => {
                // already checked
                if (activeBibleIds.includes(id)) return

                const otherMatch = await this.bibleDetection(id, textChunk, isCancelled)
                if (otherMatch?.confidence && otherMatch.confidence > highestConfidence) {
                    highestConfidence = otherMatch.confidence
                    this.newMatch({ ...otherMatch, scriptureIsNewTranslation: true })
                }
            })
        )

        return match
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

    private static async bibleDetection(id: string, textChunk: string, isCancelled?: () => boolean, referencesOnly = false) {
        const bibleCache = await BibleCacheManager.getCache(id)
        if (!bibleCache || isCancelled?.()) return null

        const match = await bibleCache.search(textChunk, AiManager.liveContent, isCancelled, referencesOnly)
        if (!match) return null

        match.scriptureTranslation = id
        return match
    }

    /////

    static newMatch(match: MatchResult) {
        if (match.type === "empty" || !match.content) return
        if (match.type === "scripture" && AiManager.liveContent === match.content) return

        if (match.type !== "scripture" && match.type !== "scripture_version") return // WIP only scripture is implemented
        if (this.isStillSaid(match)) return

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
        if (isRepeat && match.scriptureMatchType !== "content") return true

        const last = this.lastSaid.get(key)
        const isStillSaid = !!last && now - last.at < this.STILL_SAID_MS
        this.lastSaid.set(key, { at: now, confidence: Math.max(match.confidence, isStillSaid ? last.confidence : 0) })
        return isStillSaid && match.confidence <= last.confidence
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

    static liveContent: string = ""
    private static triggerMatchAction(match: MatchResult) {
        if (match.type === "scripture_version") {
            if (match.scriptureTranslation) setActiveScripture(match.scriptureTranslation)
        } else if (match.type === "scripture") {
            startScripture({ reference: match.content })
            this.outputUpdate(match.content)
        }
    }

    private static outputUpdate(content: string) {
        this.liveContent = content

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

            // "John 3" and a moment later "verse 16" is one reference
            const chapter = content.content.split(":")[0]
            active = active.filter((a) => now - a.timestamp > 2000 || a.content.split(":")[0] !== chapter)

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
