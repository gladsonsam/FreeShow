// Windows tools may prefix UTF-8 JSON with a byte-order mark. JSON.parse
// rejects it, which otherwise breaks every IPC handler that reads the store.
export function deserializeStoreJson(text: string) {
    return JSON.parse(text.replace(/^\uFEFF/, ""))
}
