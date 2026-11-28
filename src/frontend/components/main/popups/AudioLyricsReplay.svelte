<script lang="ts">
    import { onMount } from "svelte"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { audioFileReplay, exportAudioReplay, startAudioReplay, stopAudioReplay } from "../../../audio/lyrics/audioFileReplay"
    import { openShow } from "../../helpers/show"
    import { activePage, activePopup } from "../../../stores"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import T from "../../helpers/T.svelte"
    let file: File | null = null
    let engine: "whisper" | "nemotron" = "whisper"
    let language = "en"
    let modelReady = false
    let checking = false
    let modelError = ""
    let previousEngine: "whisper" | "nemotron" = engine
    $: if (engine !== previousEngine) {
        previousEngine = engine
        checkModel()
    }
    $: busy = $audioFileReplay.state === "preparing" || $audioFileReplay.state === "running"
    $: rows = $audioFileReplay.events
        .filter((event) => event.candidates.length)
        .slice(-15)
        .reverse()
    onMount(checkModel)
    async function checkModel() {
        const current = engine
        checking = true
        modelError = ""
        const engineId = current === "whisper" ? "lyrics-whisper" : "nemotron"
        const result = await requestMain(Main.AI_GET_STATUS, { engineId }, undefined, 120000)
        if (current !== engine) return
        checking = false
        modelReady = !!result?.[engineId]?.ready
        modelError = result?.[engineId]?.error || ""
    }
    async function downloadModel() {
        const engineId = engine === "whisper" ? "lyrics-whisper" : "nemotron"
        checking = true
        try {
            const result = await requestMain(Main.AI_SETUP, { action: "download", engineId }, undefined, 30 * 60 * 1000)
            if (!result) modelError = "Model download did not complete."
        } finally {
            await checkModel()
        }
    }
    function select(event: Event) {
        file = (event.currentTarget as HTMLInputElement).files?.[0] || null
    }
    function format(ms: number) {
        const seconds = Math.floor(ms / 1000)
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    }
    function open(id: string) {
        openShow(id)
        activePage.set("show")
        activePopup.set(null)
    }
</script>

<div class="audioReplay">
    <p><T id="settings.auto_lyrics_audio_note" /></p>
    <label><T id="settings.auto_lyrics_audio_file" /><input type="file" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg,.aac,.opus" disabled={busy} on:change={select} /></label>
    <label><T id="ai.engine" /><select bind:value={engine} disabled={busy || checking}><option value="whisper">Whisper medium · singing</option><option value="nemotron">Nemotron · streaming</option></select></label>
    <label><T id="settings.auto_lyrics_audio_language" /><input bind:value={language} disabled={busy} placeholder="en" /></label>
    {#if checking}<p><T id="settings.auto_lyrics_audio_model_wait" /></p>
    {:else if !modelReady}<p>{modelError}</p>
        <MaterialButton on:click={downloadModel}><T id="settings.auto_lyrics_audio_download" /></MaterialButton>{/if}
    <div class="actions">
        <MaterialButton on:click={() => file && startAudioReplay(file, engine, language)} disabled={busy || checking || !modelReady || !file}><T id="settings.auto_lyrics_audio_process" /></MaterialButton>
        {#if busy}<MaterialButton on:click={stopAudioReplay}><T id="actions.stop" /></MaterialButton>{/if}
        <MaterialButton on:click={exportAudioReplay} disabled={!$audioFileReplay.events.length}><T id="settings.auto_lyrics_audio_export" /></MaterialButton>
    </div>
    <p aria-live="polite">{$audioFileReplay.fileName} · {$audioFileReplay.state} · {format($audioFileReplay.processedMs)}</p>
    {#if $audioFileReplay.error}<p role="alert">{$audioFileReplay.error}</p>{/if}
    {#each rows as event}
        {@const candidate = event.candidates[0]}
        <div class="result">
            <div>
                <strong>{format(event.audioMs)} · {candidate.title}</strong>
                {#if candidate.slide}<p><T id="settings.auto_lyrics_audio_possible_slide" /> {candidate.slide.index + 1}{candidate.slide.ambiguous ? " · ?" : ""}</p>
                    <p>{candidate.slide.text}</p>{/if}
                <p class="heard">{event.transcript}</p>
            </div>
            <MaterialButton on:click={() => open(candidate.id)}><T id="settings.auto_lyrics_recognition_open" /></MaterialButton>
        </div>
    {/each}
</div>

<style>
    .audioReplay {
        display: grid;
        gap: 12px;
        padding: 10px;
    }
    label {
        display: grid;
        gap: 5px;
    }
    p {
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
    }
    select,
    input:not([type="file"]) {
        background: var(--secondary);
        color: inherit;
        border: 1px solid var(--secondary);
        border-radius: 4px;
        padding: 8px;
    }
    .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
    }
    .result {
        display: flex;
        gap: 12px;
        align-items: center;
        justify-content: space-between;
        border-top: 1px solid var(--secondary);
        padding-top: 10px;
    }
    .result > div {
        min-width: 0;
        overflow-wrap: anywhere;
    }
    .heard {
        opacity: 0.65;
    }
</style>
