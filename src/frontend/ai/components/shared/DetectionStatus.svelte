<script lang="ts">
    import { videoPlaybackPriority } from "../../../audio/playbackPriority"
    import Icon from "../../../components/helpers/Icon.svelte"
    import T from "../../../components/helpers/T.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import { activeTriggerFunction, ai, sttTempDisabled } from "../../../stores"
    import { detectionState, liveDetectionState } from "../../stt/detectionState"

    export let compact = false
    $: status = detectionState(!!$ai.enabled, $sttTempDisabled, $videoPlaybackPriority, $liveDetectionState)
    $: icon = status === "listening" ? "microphone" : status === "video" || status === "paused" ? "pause" : status === "error" ? "warning" : "clock"
    function toggle() {
        if (status === "listening" || status === "loading") sttTempDisabled.set(true)
        else {
            sttTempDisabled.set(false)
            activeTriggerFunction.set(`toggle_stt_listening:on`)
        }
    }
</script>

<div class="detection-status status-{status}" class:compact>
    <span class="status-icon" aria-hidden="true"><Icon id={icon} color={status === "video" || status === "paused" ? "#e0a800" : status === "error" ? "#ff5050" : ""} white /></span>
    <div class="status-copy" role="status" aria-live="polite">
        <strong><T id={`ai.detection_${status}`} /></strong>
        {#if !compact || status !== "listening"}<p><T id={`ai.detection_${status}_hint`} /></p>{/if}
    </div>
    {#if status !== "video" && status !== "off"}
        <MaterialButton small style="flex-shrink: 0;padding: 6px 10px;" variant={status === "paused" || status === "error" ? "contained" : "text"} icon={status === "listening" || status === "loading" ? "pause" : "play"} on:click={toggle}>
            <T id={status === "listening" || status === "loading" ? "ai.pause_detection" : status === "error" ? "ai.retry_detection" : "ai.resume_detection"} />
        </MaterialButton>
    {/if}
</div>

<style>
    .detection-status {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 16px;
        background: var(--primary-darkest);
        border: 1px solid var(--primary-lighter);
        border-radius: 6px;
        color: var(--text);
    }
    .status-icon {
        display: flex;
        opacity: 0.6;
    }
    .status-listening .status-icon {
        opacity: 1;
        color: var(--secondary);
    }
    .status-paused .status-icon,
    .status-video .status-icon {
        color: #e0a800;
        opacity: 1;
    }
    .status-error .status-icon {
        color: #ff5050;
        opacity: 1;
    }
    .status-copy {
        flex: 1;
        min-width: 0;
    }
    strong {
        display: block;
        font-size: 0.9rem;
    }
    p {
        margin: 4px 0 0;
        font-size: 0.78rem;
        line-height: 1.4;
        opacity: 0.7;
        white-space: normal;
    }
    .compact {
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        flex: 1;
        gap: 8px;
    }
    .compact .status-icon {
        display: none;
    }
    .compact strong {
        font-size: 0.82rem;
    }
    .compact p {
        font-size: 0.72rem;
    }
</style>
