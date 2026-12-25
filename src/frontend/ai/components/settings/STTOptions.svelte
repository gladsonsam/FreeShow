<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import type { EngineStatus } from "../../../../types/ai/Ai"
    import { requestMain } from "../../../IPC/main"
    import { AudioMicrophone } from "../../../audio/audioMicrophone"
    import { onMount } from "svelte"
    import MaterialPopupButton from "../../../components/inputs/MaterialPopupButton.svelte"
    import Title from "../../../components/input/Title.svelte"
    import MaterialDropdown from "../../../components/inputs/MaterialDropdown.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { activePopup, ai, mediaDownloads, popupData } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { resolveSttEngine } from "../../stt/stt"

    $: options = $ai.stt || {}

    function updateValue(key: string, value: any) {
        ai.update((a) => {
            if (!a.stt) a.stt = {}
            a.stt[key] = value

            return a
        })
    }

    function updateMicrophone(id: string) {
        const label = id ? microphones.find((microphone) => microphone.value === id)?.label || "" : ""
        ai.update((a) => ({ ...a, stt: { ...a.stt, micDeviceId: id, micDeviceLabel: label } }))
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

    let microphones: { value: string; label: string }[] = [{ value: "", label: translateText("ai.system_microphone") }]
    function getMicrophones() {
        AudioMicrophone.getList().then((devices) => {
            microphones = [{ value: "", label: translateText("ai.system_microphone") }, ...devices.map((device) => ({ value: device.deviceId, label: device.label }))]
        })
    }

    const engineOptions = [
        { value: "parakeet", label: "Parakeet" },
        { value: "lyrics-whisper", label: "Whisper medium" },
        { value: "nemotron", label: "Nemotron" }
    ]
    $: selectedEngine = $ai.stt?.engine || resolveSttEngine()
</script>

<Title label="ai.transcription" icon="microphone" />
<MaterialDropdown label="ai.engine" options={engineOptions} value={selectedEngine} on:change={(event) => updateValue("engine", event.detail)} />

<MaterialPopupButton
    label="ai.manage_model"
    name={status?.ready ? "ai.model_ready" : "ai.model_setup"}
    value={selectedEngine}
    popupId="ai_model_manager"
    icon="edit"
    openEvent={() => {
        popupData.set({ mode: "transcription" })
        activePopup.set("ai_model_manager")
    }}
/>

<MaterialDropdown label="ai.microphone_input" options={microphones} value={options.micDeviceId || ""} on:change={(e) => updateMicrophone(e.detail)} />
{#if status?.error}<Tip type="warning" value={status.error} top={8} />{/if}

<Tip type="info" value="settings.auto_lyrics_shared_engine" top={8} />
