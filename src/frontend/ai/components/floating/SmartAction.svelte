<script lang="ts">
    import { fly } from "svelte/transition"
    import { autoLyricsController } from "../../../audio/lyrics/autoLyricsController"
    import { songRecognition, songRecognitionController } from "../../../audio/lyrics/songRecognitionController"
    import { getShortBibleName } from "../../../components/drawer/bible/scripture"
    import Icon from "../../../components/helpers/Icon.svelte"
    import { openShow } from "../../../components/helpers/show"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import { activePage, aiSmartAction, scriptures, showsCache } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import AiRing from "./AiRing.svelte"
    import ConfidenceMeter from "./ConfidenceMeter.svelte"

    $: smartAction = $aiSmartAction

    // Words being sung that the arrangement on screen leaves out. Other slides are marked in the slide list.
    $: missingSlide = $songRecognition.hint?.otherLayout ? $songRecognition.hint : null
    $: missingSlideShow = missingSlide ? $showsCache[missingSlide.showId] : null
    $: song = $songRecognition.candidates[0]

    function openSong() {
        openShow(song.id)
        activePage.set("show")
        songRecognitionController.opened(song.id)
    }
</script>

<!-- this will show the latest transcript segment (& interim) -->
<!-- {#if !isOpen && isListening && ($sttTranscript.finalized || $sttTranscript.unprocessed)}
    <div class="ticker-wrap">
        <AiRing {state} {audioLevel} borderRadius="12px" borderWidth="1.5px">
            <button class="ticker" on:click={toggleExpand}>
                {$sttTranscript.finalized}{#if $sttTranscript.unprocessed}{" "}<span class="interim">{$sttTranscript.unprocessed}</span>{/if}
            </button>
        </AiRing>
    </div>
{/if} -->

{#if missingSlide || song || smartAction}
    <div class="ticker-wrap" transition:fly={{ x: 45 + 62 / 2, duration: 200 }}>
        <!-- border-radius: 50px 10px 10px 50px; -->
        <MaterialButton
            style="padding: 0;border-radius: 50px;"
            on:click={() => {
                if (missingSlide) autoLyricsController.showSuggestedSlide()
                else if (song) openSong()
                else if (smartAction?.trigger) {
                    smartAction.trigger()
                    setTimeout(() => aiSmartAction.set(null), 500)
                } else {
                    aiSmartAction.set(null)
                }
            }}
        >
            <!-- borderRadius="20px 10px 10px 20px" -->
            <AiRing opacity={0.85}>
                <div class="suggestion" style="margin-right: calc((62px / 2) - 4px);">
                    {#if missingSlide}
                        <Icon id="play" white />
                        <p>Click to present:</p>
                        <span class="lyrics">{missingSlide.text.split("\n")[0]}</span>
                        <span class="translation">({missingSlideShow?.name} · {missingSlideShow?.layouts?.[missingSlide.layoutId]?.name})</span>
                    {:else if song}
                        <Icon id="song" white />
                        <p>{translateText("main.open")}:</p>
                        <span class="lyrics">{song.title}</span>
                    {:else if smartAction?.action === "presented"}
                        <Icon id="check" white />
                        <p>Presented:</p>
                        <span style="font-weight: bold;">{smartAction.content}</span>
                    {:else if smartAction?.action === "present"}
                        <Icon id="play" white />

                        <p>Click to present:</p>
                        <span style="font-weight: bold;">
                            {smartAction.content}

                            {#if smartAction?.scriptureTranslation}
                                <span class="translation">({getShortBibleName($scriptures[smartAction.scriptureTranslation]?.name)})</span>
                            {/if}
                        </span>
                    {:else if smartAction?.action === "open_scripture"}
                        <Icon id="scripture" white />

                        <p>{translateText("main.open")}:</p>
                        <span style="font-weight: bold;">
                            {smartAction.content}
                        </span>
                    {/if}

                    {#if !missingSlide && !song && smartAction?.confidence}
                        <ConfidenceMeter confidence={smartAction.confidence} />
                    {/if}
                </div>
            </AiRing>
        </MaterialButton>
    </div>
{/if}

<style>
    /* on the closed bubble's row, to its left (bubble: 62px at 45px/45px) */
    .ticker-wrap {
        display: flex;
        max-width: 60vw;

        position: fixed;
        /* right: 112px; */
        right: calc(45px + (62px / 2));
        bottom: calc(45px + (62px / 2));
        transform: translateY(50%);
        z-index: 4998;

        /* the ring's inner card is opaque; the drop shadow lifts it off whatever panel is behind */
        filter: drop-shadow(0 8px 25px rgba(0, 0, 0, 0.5));
    }

    .suggestion {
        display: flex;
        align-items: center;
        gap: 8px;

        padding: 8px 12px;
    }

    .lyrics {
        font-weight: bold;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .translation {
        opacity: 0.7;
    }
</style>
