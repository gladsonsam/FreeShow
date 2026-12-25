import { Main } from "../../types/IPC/Main"
import { sendMain } from "../IPC/main"

// What the AI thought and what the operator did about it, for comparing afterwards.
// The main process drops these unless training capture is on.
export function logTrainingEvent(type: "song_prediction" | "song_suggestion_response" | "slide_suggestion" | "scripture_suggestion" | "microphone", data: Record<string, unknown>) {
    sendMain(Main.TRAINING_EVENT, { type, data: { observedUtcMs: Date.now(), ...data } })
}
