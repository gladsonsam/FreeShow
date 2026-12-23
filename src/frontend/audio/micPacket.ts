// Current worklets attach a meter level; older ones send the PCM bytes directly.
export function micPacketBytes(packet: unknown): Uint8Array | null {
    const buffer = packet instanceof Uint8Array || packet instanceof ArrayBuffer ? packet : (packet as { buffer?: unknown } | null)?.buffer
    const bytes = buffer instanceof Uint8Array ? buffer : buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : null
    return bytes && bytes.byteLength > 0 && bytes.byteLength % 2 === 0 ? bytes : null
}
