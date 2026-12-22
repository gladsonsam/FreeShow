import { lyricWords } from "./songRecognition"

// Speech models describe sounds they can't transcribe: "(music)", "[INAUDIBLE]", "♪".
// The brackets are the signal, so no word list is needed for any particular language.
const SOUND_LABEL = /[[(（【][^\])）】]*[\])）】]?/g
const MAX_LOOP_WORDS = 8

// The words that were plausibly said or sung, with labels and decoder loops removed.
export function heardWords(text: string): string[] {
    let words = lyricWords(text.replace(SOUND_LABEL, " "))
    // A stuck decoder repeats one phrase for the whole window. Two repeats keep a real refrain.
    for (let size = 1; size <= MAX_LOOP_WORDS; size++) {
        const kept: string[] = []
        for (const word of words) {
            kept.push(word)
            const tail = kept.slice(-3 * size)
            if (tail.length === 3 * size && tail.every((w, i) => w === tail[i % size])) kept.length -= size
        }
        words = kept
    }
    return words
}
