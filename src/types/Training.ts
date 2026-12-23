export interface TrainingConfig {
    enabled: boolean
    obsEnabled: boolean
    obsUrl: string
    recordAudio: boolean
}
export interface TrainingStatus extends TrainingConfig {
    file: string
    obsConnected: boolean
    passwordSet: boolean
    error: string
}
export interface TrainingOutputEvent {
    observedUtcMs: number
    observedMonotonicMs: number
    rendererSession: string
    outputId: string
    reason: "initial" | "changed" | "removed" | "snapshot_updated"
    actor: string
    state: unknown
    snapshot: unknown
}
