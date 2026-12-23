import { lyricWords } from "./songRecognition"

// Speech models describe sounds they can't transcribe: "(music)", "[INAUDIBLE]", "♪".
// The brackets are the signal, so no word list is needed for any particular language.
const SOUND_LABEL = /[[(（【][^\])）】]*[\])）】]?|[♪♫♬]/g
const MAX_LOOP_WORDS = 8

// A stuck decoder repeats one phrase for the whole window. Two repeats keep a real refrain.
function withoutLoops<T>(items: T[], key: (item: T) => string): T[] {
    for (let size = 1; size <= MAX_LOOP_WORDS; size++) {
        const kept: T[] = []
        for (const item of items) {
            kept.push(item)
            const tail = kept.slice(-3 * size)
            if (tail.length === 3 * size && tail.every((w, i) => key(w) === key(tail[i % size]))) kept.length -= size
        }
        items = kept
    }
    return items
}

// The words that were plausibly said or sung, with labels and decoder loops removed.
export function heardWords(text: string): string[] {
    return withoutLoops(lyricWords(text.replace(SOUND_LABEL, " ")), (word) => word)
}

// The same, still readable: for the transcript and anything that searches it.
export function heardText(text: string): string {
    const words = text.replace(SOUND_LABEL, " ").split(/\s+/).filter(Boolean)
    return withoutLoops(words, (word) => lyricWords(word).join(" ") || word).join(" ")
}
