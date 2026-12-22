<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { resolveSttEngine } from "../../stt/stt"
    import DetectionStatus from "../shared/DetectionStatus.svelte"
    import MaterialToggleSwitch from "../../../components/inputs/MaterialToggleSwitch.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { activePopup, ai, popupData, sttTempDisabled } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import TrainingOptions from "./TrainingOptions.svelte"
    import AutoLyricsOptions from "./AutoLyricsOptions.svelte"
    import AutoScriptureOptions from "./AutoScriptureOptions.svelte"
    import STTOptions from "./STTOptions.svelte"

    $: isEnabled = $ai.enabled

    async function updateValue(key: string, value: any) {
        ai.update((a) => {
            a[key] = value
            return a
        })

        if (key === "enabled" && value) {
            sttTempDisabled.set(false)
            const engine = resolveSttEngine()
            const status = await requestMain(Main.AI_GET_STATUS, { engineId: engine })
            if (!$ai.enabled || status?.[engine]?.ready) return
            popupData.set({ mode: "transcription" })
            activePopup.set("ai_model_manager")
        }
    }
</script>

<Tip type="info" value="ai.smart_intro" bottom={16} />

<MaterialToggleSwitch label={translateText("actions.enable_specific", null, ["settings.ai"])} checked={isEnabled} on:change={(e) => updateValue("enabled", e.detail)} />

{#if isEnabled}
    <MaterialToggleSwitch label="ai.quiet" checked={!!$ai.quiet} on:change={(e) => updateValue("quiet", e.detail)} />
    <Tip type="info" value="ai.quiet_hint" top={8} />
    <div class="live-status"><DetectionStatus /></div>
    <STTOptions />

    <AutoScriptureOptions />

    <AutoLyricsOptions />
{:else}
    <Tip type="info" value="ai.hint" top={20} />
    <Tip type="warning" value="ai.privacy_details" top={10} />
{/if}

<TrainingOptions />

<style>
    .live-status {
        margin-top: 16px;
    }
</style>
