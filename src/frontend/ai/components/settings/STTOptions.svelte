<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import type { EngineStatus } from "../../../../types/ai/Ai"
    import { requestMain } from "../../../IPC/main"
    import { AudioMicrophone } from "../../../audio/audioMicrophone"
    import { onMount } from "svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import T from "../../../components/helpers/T.svelte"
    import Title from "../../../components/input/Title.svelte"
    import MaterialDropdown from "../../../components/inputs/MaterialDropdown.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { activePopup, ai, mediaDownloads, popupData } from "../../../stores"
    import { MicCapture } from "../../../audio/micCapture"
    import { resolveSttEngine } from "../../stt/stt"

    $: options = $ai.stt || {}

    function updateValue(key: string, value: any) {
        ai.update((a) => {
            if (!a.stt) a.stt = {}
            a.stt[key] = value

            return a
        })
    }

    // STATUS

    let status: EngineStatus | null = null
    $: if (selectedEngine) getStatus(selectedEngine)
    onMount(getMicrophones)
    async function getStatus(engine = selectedEngine) {
        const result = await requestMain(Main.AI_GET_STATUS, { engineId: engine })
        if (engine !== selectedEngine) return
        status = result?.[engine] || null

        if (status?.ready) getMicrophones()
    }

    // update status every time a download finishes
    let downloadingCount = 0
    $: currentlyDownloading = $mediaDownloads
    $: if (!status?.ready && currentlyDownloading) {
        if (currentlyDownloading.size < downloadingCount) getStatus()
        downloadingCount = currentlyDownloading.size
    }

    // MICS

    let microphones: { value: string; label: string }[] = []
    function getMicrophones() {
        AudioMicrophone.getList().then(async (devices) => {
            microphones = devices.map((device) => ({ value: device.deviceId, label: device.label }))

            // auto select the SYSTEM default input (the first listed device can be e.g. a continuity iPhone)
            if (!options.micDeviceId && devices.length) {
                const deviceId = await MicCapture.resolveDeviceId("")
                if (deviceId) updateValue("micDeviceId", deviceId)
            }
        })
    }

    const engineOptions = [
        { value: "lyrics-whisper", label: "Whisper medium" },
        { value: "nemotron", label: "Nemotron" }
    ]
    $: selectedEngine = $ai.stt?.engine || resolveSttEngine()
</script>

<Title label="ai.transcription" icon="microphone" />
<MaterialDropdown label="ai.engine" options={engineOptions} value={selectedEngine} on:change={(event) => updateValue("engine", event.detail)} />
<Tip type="info" value="settings.auto_lyrics_shared_engine" />

<MaterialButton
    icon="edit"
    on:click={() => {
        popupData.set({ mode: "transcription" })
        activePopup.set("ai_model_manager")
    }}
>
    <T id="ai.engine" />: {selectedEngine === "lyrics-whisper" ? "Whisper medium" : "Nemotron"}
</MaterialButton>

<MaterialDropdown label="midi.input" options={microphones} value={options.micDeviceId || ""} on:change={(e) => updateValue("micDeviceId", e.detail)} />
{#if !status?.ready}<Tip type="warning" value={status?.error || "No model available."} />{/if}
