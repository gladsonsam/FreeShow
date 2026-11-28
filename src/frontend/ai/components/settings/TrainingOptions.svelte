<script lang="ts">
    import { onMount } from "svelte"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain, sendMain } from "../../../IPC/main"
    import { refreshTrainingStatus, trainingStatus } from "../../../training/capture"
    import Title from "../../../components/input/Title.svelte"
    import MaterialToggleSwitch from "../../../components/inputs/MaterialToggleSwitch.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    let url = "ws://127.0.0.1:4455"
    let password = ""
    let error = ""
    onMount(() => {
        void refreshTrainingStatus().then(() => {
            url = $trainingStatus.obsUrl
        })
        const timer = setInterval(() => void refreshTrainingStatus(), 5000)
        return () => clearInterval(timer)
    })
    async function configure(data: any) {
        try {
            const result = await requestMain(Main.TRAINING_CONFIG, data)
            if (!result) throw new Error("Could not configure training capture")
            await refreshTrainingStatus()
            password = ""
            error = ""
        } catch (_) {
            error = "Could not save training capture settings."
        }
    }
</script>

<Title label="settings.training_capture" icon="clock" />
<MaterialToggleSwitch label="settings.training_capture_enable" checked={$trainingStatus.enabled} on:change={(event) => configure({ enabled: event.detail })} />
{#if $trainingStatus.enabled}
    <p>Records output-state changes, lyric snapshots and machine transcripts locally. Transcripts are saved while live transcription is enabled. Operator timing is not a verified sung-word cue.</p>
    <MaterialToggleSwitch label="settings.training_capture_obs" checked={$trainingStatus.obsEnabled} on:change={(event) => configure({ obsEnabled: event.detail })} />
    <label>OBS WebSocket URL <input aria-label="OBS WebSocket URL" bind:value={url} /></label>
    <label>OBS password <input aria-label="OBS password" type="password" bind:value={password} autocomplete="new-password" placeholder={$trainingStatus.passwordSet ? "Saved securely" : "Optional"} /></label>
    <MaterialButton on:click={() => configure({ obsUrl: url, ...(password ? { obsPassword: password } : {}) })}>Save OBS connection</MaterialButton>
    <p>OBS: {$trainingStatus.obsConnected ? "Connected" : "Disconnected"}. Recording is never started or stopped by this logger.</p>
    <p class="path">{$trainingStatus.file}</p>
    <MaterialButton on:click={() => sendMain(Main.TRAINING_OPEN_FOLDER)}>Open training logs</MaterialButton>
    {#if error || $trainingStatus.error}<p role="alert">{error || $trainingStatus.error}</p>{/if}
{/if}

<style>
    label {
        display: grid;
        gap: 5px;
        margin: 10px 0;
    }
    input {
        background: var(--secondary);
        color: inherit;
        border: 1px solid var(--secondary);
        border-radius: 4px;
        padding: 8px;
    }
    p {
        white-space: normal;
        overflow-wrap: anywhere;
    }
</style>
