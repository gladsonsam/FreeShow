import { derived } from "svelte/store"
import type { Outputs } from "../../types/Output"
import type { PlayingVideoState } from "../components/media/video/videoPlayer"
import { outputs, playingVideoState } from "../stores"

// Silent looping backgrounds accompany live lyrics. Other audience video playback
// takes priority over microphone recognition, including muted clips and slide items.
export function hasPriorityVideo(outputState: Outputs, videos: Record<string, PlayingVideoState>): boolean {
    return Object.entries(outputState).some(([id, output]) => output.enabled && !output.stageOutput && Object.entries(videos).some(([key, video]) => key.endsWith(`_${id}`) && !video.paused && !(video.loop && video.muted)))
}

export const videoPlaybackPriority = derived([outputs, playingVideoState], ([$outputs, $videos]) => hasPriorityVideo($outputs, $videos))
