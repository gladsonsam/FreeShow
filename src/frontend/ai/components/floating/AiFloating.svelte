<script lang="ts">
    import DetectionStatus from "../shared/DetectionStatus.svelte"
    import { detectionState, liveDetectionState } from "../../stt/detectionState"
    import { videoPlaybackPriority } from "../../../audio/playbackPriority"
    import { LiveListeningSession } from "../../stt/liveListeningSession"
    import { autoLyricsController } from "../../../audio/lyrics/autoLyricsController"
    import { songRecognition, songRecognitionController } from "../../../audio/lyrics/songRecognitionController"
    import SongSuggestions from "../../../components/main/popups/SongSuggestions.svelte"
    import { onDestroy } from "svelte"
    import { fade } from "svelte/transition"
    import Icon from "../../../components/helpers/Icon.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import { openShow } from "../../../components/helpers/show"
    import Tabs from "../../../components/main/Tabs.svelte"
    import { activePage, activePopup, activeTriggerFunction, ai, aiSmartAction, aiSttStatus, autoLyrics, language, mediaDownloads, popupData, settingsTab, showsCache, special, sttTempDisabled, sttTranscript } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { audioLevelStore, resolveSttEngine, SpeechToText } from "../../stt/stt"
    import AiChat from "./AiChat.svelte"
    import AiRing from "./AiRing.svelte"
    import AiTranscription from "./AiTranscription.svelte"
    import AiVisual from "./AiVisual.svelte"
    import SmartAction from "./SmartAction.svelte"

    let state: "loading" | "inactive" | "error" | "listening" | "processing" = "inactive"

    // Active tab state
    let activeTab: "transcription" | "chat" = "transcription"
    $: tabs = {
        transcription: { name: "ai.transcription", icon: "microphone" }
    }

    let isOpen = false
    function toggleExpand() {
        // close any visible actions
        aiSmartAction.set(null)

        setTimeout(() => (isOpen = !isOpen))
    }

    function clickOrb() {
        if (detection === "paused" || detection === "error" || detection === "inactive") toggleListening(true)
        else toggleExpand()
    }

    $: orbLabel = detection === "paused" ? `${translateText("ai.detection_paused")} · ${translateText("ai.resume_detection")}` : detection === "error" ? `${translateText("ai.detection_error")} · ${translateText("ai.retry_detection")}` : detection === "video" ? `${translateText("ai.detection_video")} · ${translateText("ai.detection_video_hint")}` : translateText("ai.transcription")

    // try to enable every time a download finishes
    let downloadingCount = 0
    $: currentlyDownloading = $mediaDownloads
    $: if (state !== "listening" && currentlyDownloading) {
        if (currentlyDownloading.size < downloadingCount) enableListening()
        downloadingCount = currentlyDownloading.size
    }

    // word confirmation animation updates
    let wordConfirmTick = 0
    let wordConfirmDurationMs = 260
    let previousWordCount = -1
    let burstWords = 0
    let burstTimer: NodeJS.Timeout | null = null
    $: updateWordConfirmation($sttTranscript.finalized, $sttTranscript.unprocessed)

    function updateWordConfirmation(finalizedText: string, unprocessedText: string) {
        const fullText = (finalizedText + (finalizedText && unprocessedText ? " " : "") + unprocessedText).trim()
        const nextCount = countRegisteredWords(fullText)

        if (previousWordCount < 0) {
            previousWordCount = nextCount
            return
        }

        const newWords = nextCount - previousWordCount
        previousWordCount = nextCount
        if (newWords <= 0) return

        burstWords += newWords
        if (!burstTimer) {
            // merge nearby rapid words
            burstTimer = setTimeout(flushWordPulseBurst, 120)
        }
    }

    function flushWordPulseBurst() {
        const wordsInBurst = burstWords
        burstWords = 0
        burstTimer = null
        if (!wordsInBurst) return

        wordConfirmDurationMs = Math.min(800, 260 + Math.max(0, wordsInBurst - 1) * 120)
        wordConfirmTick += 1
    }

    function countRegisteredWords(text: string) {
        const words = text.match(/\S+/g)
        return words?.length || 0
    }

    // STATE & SYNCHRONIZATION
    $: isEnabled = $ai.enabled
    $: micDeviceId = $ai.stt?.micDeviceId

    $: engineId = resolveSttEngineForSettings($ai.stt?.engine, $language)
    function resolveSttEngineForSettings(explicit: string | undefined, _locale: string): string {
        return explicit || resolveSttEngine()
    }
    const liveSession = new LiveListeningSession(SpeechToText, (next) => {
        state = next
        liveDetectionState.set(next)
    })
    $: liveSession.sync({ enabled: !!isEnabled, mic: micDeviceId || "", engine: engineId, paused: $sttTempDisabled || $videoPlaybackPriority })
    $: if (state === "listening" && $aiSttStatus.state === "error") liveSession.fail()

    $: detection = detectionState(!!isEnabled, $sttTempDisabled, $videoPlaybackPriority, $liveDetectionState)
    $: audioLevel = $audioLevelStore

    onDestroy(() => {
        if (burstTimer) clearTimeout(burstTimer)
        liveSession.stop()
    })

    // LISTEN TOGGLE
    $: if ($activeTriggerFunction.startsWith("toggle_stt_listening:")) {
        const action = $activeTriggerFunction.split(":")[1]
        if (action === "on") toggleListening(true)
        else if (action === "off") toggleListening(false)
        else toggleListening()
        activeTriggerFunction.set("")
    }
    function toggleListening(enable?: boolean) {
        const turnOn = enable === undefined ? !isListening : enable
        if (turnOn) {
            if (isListening) return
            sttTempDisabled.set(false)
            if (state === "error") void enableListening()
        } else {
            if (!isListening && state === "inactive") return
            sttTempDisabled.set(true)
        }
    }

    $: isListening = state === "listening"

    async function enableListening() {
        if ($sttTempDisabled || $videoPlaybackPriority || !isEnabled) return
        await liveSession.retry()
    }

    function openSettings() {
        isOpen = false
        settingsTab.set("ai")
        activePage.set("settings")
    }

    // Quiet mode keeps listening (this component owns the session) without anything on screen.
    $: quiet = !!$ai.quiet
    $: if (quiet && isOpen) isOpen = false

    $: suggestedSong = $special.autoLyrics?.recognizeSongs && !quiet ? $songRecognition.candidates[0] : null

    // Hints for the arrangement on screen are marked in the slide list instead.
    $: missingSlide = $special.autoLyrics?.recognizeSongs && !quiet && $songRecognition.hint?.otherLayout ? $songRecognition.hint : null

    // AUTO LYRICS BADGE (shares this circle instead of its own pill)
    $: lyricsEnabled = !!$special.autoLyrics?.enabled
    $: lyricsError = lyricsEnabled && $autoLyrics.status === "error"
    $: lyricsLive = lyricsEnabled && $autoLyrics.status === "listening"
    $: lyricsFollow = lyricsLive ? $autoLyrics.follow : null
    $: showLyricsBadge = !isOpen && (lyricsLive || lyricsError)

    function formatLyricsTime(totalSeconds: number) {
        const m = Math.floor(totalSeconds / 60)
        const s = Math.floor(totalSeconds % 60)
        return `${m}:${s.toString().padStart(2, "0")}`
    }

    $: lyricsTitle = lyricsError
        ? $autoLyrics.errorMsg || "Error"
        : lyricsFollow
          ? `${lyricsFollow.songName || ""}\n${translateText(`settings.auto_lyrics_follow_${lyricsFollow.state}`)}${lyricsFollow.state === "learning" ? ` · ${formatLyricsTime(lyricsFollow.passSeconds || 0)}` : lyricsFollow.state === "following" || lyricsFollow.state === "lost" ? ` · ${translateText("settings.auto_lyrics_slide")} ${lyricsFollow.slideIndex + 1}/${lyricsFollow.slideCount} · ${lyricsFollow.confidence}%` : ""}${lyricsFollow.held ? `\n${translateText("settings.auto_lyrics_holding")}` : ""}`
          : translateText("settings.auto_lyrics_waiting_song")

    function openSuggestedSong() {
        if (!suggestedSong) return
        openShow(suggestedSong.id)
        activePage.set("show")
        songRecognitionController.opened(suggestedSong.id)
    }

    function openLyricsPopup(e: MouseEvent) {
        e.stopPropagation()
        popupData.set({})
        activePopup.set("auto_lyrics")
    }
</script>

<svelte:window on:keydown={(e) => isOpen && e.key === "Escape" && toggleExpand()} />

{#if isOpen}
    <div class="backdrop" on:mousedown|self={toggleExpand} transition:fade={{ duration: 250 }}></div>
{/if}

{#if !isOpen && !quiet && state !== "inactive"}
    <SmartAction />
{/if}

<div class="speech-widget {isOpen ? 'is-open' : 'is-closed'}" class:quiet>
    {#if !isOpen && missingSlide}
        <div class="live-song-preview" aria-live="polite">
            <button class="open" on:click={() => autoLyricsController.showSuggestedSlide()}>
                <span>{$showsCache[missingSlide.showId]?.name || ""} · {$showsCache[missingSlide.showId]?.layouts?.[missingSlide.layoutId]?.name || ""}</span>
                <strong class="lyrics">{missingSlide.text}</strong>
                <span>{translateText("settings.auto_lyrics_missing_slide")}</span>
            </button>
            <MaterialButton icon="close" title="actions.close" style="padding: 8px;" on:click={() => songRecognitionController.dismissHint()} />
        </div>
    {:else if !isOpen && suggestedSong}
        <div class="live-song-preview" aria-live="polite">
            <button class="open" on:click={openSuggestedSong}>
                <span>{translateText("settings.auto_lyrics_suggested_song")}</span>
                <strong>{suggestedSong.title}</strong>
            </button>
            <MaterialButton icon="close" title="actions.close" style="padding: 8px;" on:click={() => songRecognitionController.dismiss(suggestedSong.id)} />
        </div>
    {/if}
    {#if showLyricsBadge}
        <button class="lyrics-badge state-{lyricsFollow?.state || 'idle'}" class:error={lyricsError} title={lyricsTitle} on:click={openLyricsPopup} aria-label="Auto Lyrics">
            <Icon id="lyrics" size={0.85} white />
        </button>
    {/if}
    {#if !isOpen}
        <AiRing state={detection === "paused" || detection === "video" ? "paused" : state} {audioLevel} borderRadius="50%" opacity={0.8} fill {wordConfirmTick} {wordConfirmDurationMs}>
            <AiVisual {state} paused={detection === "paused" || detection === "video"} resumable={detection === "paused"} label={orbLabel} on:click={clickOrb} />
        </AiRing>
    {:else}
        <AiRing state={detection === "paused" || detection === "video" ? "paused" : state} style="--ai-panel-background: var(--primary);" {audioLevel} borderRadius="12px" opacity={1} fill {wordConfirmTick} {wordConfirmDurationMs}>
            <div class="modal-view" transition:fade={{ duration: 100 }}>
                <div class="card-header">
                    <Tabs {tabs} bind:active={activeTab} />

                    <div class="headerActions">
                        <MaterialButton icon="settings" title="menu.settings" style="padding: 10px;" on:click={openSettings} />

                        <MaterialButton class="popup-close" icon="close" iconSize={1.2} title="actions.close" style="padding: 8px;" on:click={toggleExpand} />
                    </div>
                </div>

                <div class="modal-status"><DetectionStatus /></div>
                {#if activeTab === "transcription"}
                    {#if $special.autoLyrics?.recognizeSongs}<SongSuggestions />{/if}
                    <AiTranscription {state} />
                {:else if activeTab === "chat"}
                    <AiChat />
                {/if}
            </div>
        </AiRing>
    {/if}
</div>

<style>
    .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.65);
        backdrop-filter: blur(8px);
        z-index: 5000;
    }

    .speech-widget {
        position: fixed;
        z-index: 5000;
        font-family: inherit;
        transition:
            top 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            left 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            right 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            bottom 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            width 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            height 0.4s cubic-bezier(0.16, 1, 0.3, 1),
            transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .speech-widget.is-closed {
        bottom: 45px;
        right: 45px;
        width: 62px;
        height: 62px;
        transform: translate(0, 0);
    }

    .modal-status {
        padding: 12px 16px;
    }

    /* auto-lyrics status badge sharing the STT circle (no separate pill) */
    .live-song-preview {
        position: absolute;
        right: 0;
        bottom: 88px;
        width: 300px;
        max-width: calc(100vw - 90px);
        display: flex;
        align-items: center;
        text-align: left;
        white-space: normal;
        overflow-wrap: anywhere;
        color: var(--text);
        background: var(--primary);
        border: 1px solid var(--secondary);
        border-radius: 12px;
        box-shadow: 0 6px 22px rgb(0 0 0 / 0.3);
    }
    .live-song-preview .open {
        flex: 1;
        min-width: 0;
        display: grid;
        gap: 5px;
        padding: 12px 16px;
        text-align: left;
        font: inherit;
        color: inherit;
        background: none;
        border: none;
        cursor: pointer;
    }
    .speech-widget.quiet {
        display: none;
    }
    .live-song-preview span {
        font-size: 0.8em;
        opacity: 0.75;
    }
    .live-song-preview .lyrics {
        white-space: pre-line;
    }
    .live-song-preview:hover {
        border-color: var(--text);
    }
    .lyrics-badge {
        position: absolute;
        top: -7px;
        left: -7px;
        z-index: 2;

        width: 26px;
        height: 26px;
        border-radius: 50%;
        background-color: rgb(17 24 39 / 0.95);
        border: 2px solid #888;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
        cursor: pointer;

        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        color: inherit;
    }
    .lyrics-badge:hover {
        transform: scale(1.12);
    }
    .lyrics-badge.state-ready {
        border-color: #7cc7ff;
    }
    .lyrics-badge.state-learning {
        border-color: #e0a800;
        animation: lyricsPulse 1.2s ease-in-out infinite;
    }
    .lyrics-badge.state-following {
        border-color: #54c469;
    }
    .lyrics-badge.state-lost {
        border-color: #888;
    }
    .lyrics-badge.error {
        border-color: #ff5050;
    }
    @keyframes lyricsPulse {
        0%,
        100% {
            opacity: 1;
        }
        50% {
            opacity: 0.45;
        }
    }
    .speech-widget.is-open {
        bottom: 50%;
        right: 50%;
        transform: translate(50%, 50%);
        width: 560px;
        height: 400px;
        max-width: 90vw;
        max-height: 85vh;
    }

    .modal-view {
        display: flex;
        flex-direction: column;
        height: 100%;
    }

    .card-header {
        padding: 5px 10px 5px 15px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-bottom: 1px solid #1e293b;
        background-color: rgb(0 0 0 / 0.1);
    }

    .card-header :global(.tabs) {
        background-color: transparent;
    }
    .card-header :global(.tabs button) {
        padding: 8px 12px;
    }
    .card-header :global(.tabs button.isActive) {
        background-color: rgb(0 0 0 / 0.15) !important;
    }

    .headerActions {
        display: flex;
        align-items: center;
        gap: 2px;
    }
</style>
