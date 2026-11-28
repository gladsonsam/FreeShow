<script lang="ts">
    import Title from "../../../components/input/Title.svelte"
    import MaterialToggleSwitch from "../../../components/inputs/MaterialToggleSwitch.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import SongSuggestions from "../../../components/main/popups/SongSuggestions.svelte"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { autoLyricsController } from "../../../audio/lyrics/autoLyricsController"
    import { activePopup, ai, popupData, special, sttTempDisabled } from "../../../stores"
    $: enabled = !!$special.autoLyrics?.recognizeSongs
    async function toggle(enabled: boolean) {
        special.update((value) => ({ ...value, autoLyrics: { ...(value.autoLyrics || {}), recognizeSongs: enabled } }))
        if (enabled) {
            // Recommend Whisper for a fresh setup; preserve an explicitly chosen
            // shared engine when enabling another detector.
            ai.update((value) => ({ ...value, enabled: true, stt: { ...value.stt, engine: value.stt?.engine || "lyrics-whisper" } }))
            sttTempDisabled.set(false)
        }
        await autoLyricsController.applySettings($special.autoLyrics)
        if (!enabled || !$special.autoLyrics?.recognizeSongs) return
        const engine = $ai.stt?.engine || "nemotron"
        const status = await requestMain(Main.AI_GET_STATUS, { engineId: engine })
        if (!$special.autoLyrics?.recognizeSongs || !$ai.enabled) return
        if (!status?.[engine]?.ready) {
            popupData.set({ mode: "transcription" })
            activePopup.set("ai_model_manager")
        }
    }
</script>

<Title label="popup.auto_lyrics" icon="lyrics" />
<MaterialToggleSwitch label="settings.auto_lyrics_recognize" checked={enabled} on:change={(event) => toggle(event.detail)} />
<Tip type="info" value="settings.auto_lyrics_live_hint" />
{#if enabled}
    <Tip type="info" value="settings.auto_lyrics_live_delay" />
    <SongSuggestions />
{/if}
