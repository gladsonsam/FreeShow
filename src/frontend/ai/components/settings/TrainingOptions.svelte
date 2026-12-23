<script lang="ts">
    import { onMount } from "svelte"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain, sendMain } from "../../../IPC/main"
    import { refreshTrainingStatus, trainingStatus } from "../../../training/capture"
    import Title from "../../../components/input/Title.svelte"
    import MaterialToggleSwitch from "../../../components/inputs/MaterialToggleSwitch.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../../components/inputs/MaterialTextInput.svelte"
    import InputRow from "../../../components/input/InputRow.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import T from "../../../components/helpers/T.svelte"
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
    <Tip type="info" value="ai.capture_hint" top={8} bottom={12} />
    <MaterialToggleSwitch label="settings.training_capture_audio" checked={$trainingStatus.recordAudio} on:change={(event) => configure({ recordAudio: event.detail })} />
    <MaterialToggleSwitch label="settings.training_capture_obs" checked={$trainingStatus.obsEnabled} on:change={(event) => configure({ obsEnabled: event.detail })} />
    {#if $trainingStatus.obsEnabled}
        <MaterialTextInput label="ai.obs_url" bind:value={url} />
        <MaterialTextInput label="ai.obs_password" type="password" bind:value={password} autofill="new-password" placeholder={$trainingStatus.passwordSet ? "ai.password_saved" : "ai.optional"} />
        <InputRow>
            <MaterialButton icon="save" on:click={() => configure({ obsUrl: url, ...(password ? { obsPassword: password } : {}) })}><T id="ai.save_obs" /></MaterialButton>
        </InputRow>
        {#key $trainingStatus.obsConnected}<Tip type="info" value={$trainingStatus.obsConnected ? "ai.obs_connected" : "ai.obs_disconnected"} top={8} />{/key}
    {/if}
    <InputRow>
        <MaterialButton icon="folder" on:click={() => sendMain(Main.TRAINING_OPEN_FOLDER)}><T id="ai.open_training_logs" /></MaterialButton>
    </InputRow>
    {#if $trainingStatus.file}<p class="path">{$trainingStatus.file}</p>{/if}
    {#if error || $trainingStatus.error}<Tip type="warning" value={error || $trainingStatus.error} top={8} />{/if}
{/if}

<style>
    .path {
        margin: 8px 0;
        font-size: 0.75rem;
        opacity: 0.6;
        white-space: normal;
        overflow-wrap: anywhere;
    }
</style>
