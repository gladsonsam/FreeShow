<script lang="ts">
    import { songRecognition, songRecognitionController } from "../../../audio/lyrics/songRecognitionController"
    import { ai, aiSttStatus, activePage, activePopup, settingsTab, sttTempDisabled } from "../../../stores"
    import { openShow } from "../../helpers/show"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import T from "../../helpers/T.svelte"
    function open(id: string) {
        openShow(id)
        songRecognitionController.opened(id)
        activePage.set("show")
        activePopup.set(null)
    }
    function settings() {
        settingsTab.set("ai")
        activePage.set("settings")
        activePopup.set(null)
    }
</script>

<div class="recognition" aria-live="polite">
    {#if $songRecognition.status === "error"}
        <p><T id="settings.auto_lyrics_recognition_error" /></p>
    {:else if !$ai.enabled || $sttTempDisabled || $aiSttStatus.state !== "listening"}
        <p><T id="settings.auto_lyrics_recognition_setup" /></p>
        <MaterialButton on:click={settings}><T id="ai.transcription" /></MaterialButton>
    {:else if $songRecognition.status === "indexing"}
        <p><T id="settings.auto_lyrics_recognition_indexing" /></p>
    {:else}
        <p><T id="settings.auto_lyrics_recognition_listening" /> · {$songRecognition.count} <T id="settings.auto_lyrics_recognition_songs" /></p>
    {/if}
    {#each $songRecognition.candidates as candidate (candidate.id)}
        <div class="candidate">
            <div>
                <strong>{candidate.title}</strong>
                <p>{candidate.excerpt}</p>
            </div>
            <MaterialButton on:click={() => open(candidate.id)}><T id="settings.auto_lyrics_recognition_open" /></MaterialButton>
            <MaterialButton icon="close" title="actions.close" on:click={() => songRecognitionController.dismiss(candidate.id)} />
        </div>
    {/each}
</div>

<style>
    .recognition {
        padding: 10px;
    }
    .candidate {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        margin-top: 12px;
    }
    .candidate > div {
        min-width: 0;
    }
    .candidate p {
        opacity: 0.7;
        overflow-wrap: anywhere;
    }
</style>
