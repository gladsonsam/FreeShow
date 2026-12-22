import { lyricWords, type LyricDocument, type LyricCandidate } from "./songRecognition"
function titleKey(title: string) {
    return lyricWords(title.replace(/\s+\d+$/, "")).join(" ")
}
function shingles(text: string) {
    const words = lyricWords(text)
    return new Set(words.slice(0, -2).map((word, i) => `${word} ${words[i + 1]} ${words[i + 2]}`))
}
// A project can select the intended arrangement of an identified song, but it cannot
// turn an unrelated global result into a planned song merely because the title matches.
export function sameLyricWork(a: LyricDocument, b: LyricDocument) {
    return titleKey(a.title) === titleKey(b.title) && sharedLyrics(a, b) >= 0.55
}
// Imported copies carry other titles ("Shout to the Lord" / "My Jesus, My Saviour"), so
// only the words can tell that two shows are the same song.
export function sameLyrics(a: LyricDocument, b: LyricDocument) {
    return sharedLyrics(a, b) >= 0.4
}
function sharedLyrics(a: LyricDocument, b: LyricDocument) {
    const x = shingles(a.text),
        y = shingles(b.text)
    let shared = 0
    for (const phrase of x) if (y.has(phrase)) shared++
    return shared >= 4 ? shared / Math.max(1, Math.min(x.size, y.size)) : 0
}
export function preferProjectVersion(candidates: LyricCandidate[], documents: Map<string, LyricDocument>, preferredIds: Set<string>) {
    const first = candidates[0],
        source = first && documents.get(first.id)
    if (!source || preferredIds.has(first.id)) return false
    const alternative = candidates.find((candidate) => preferredIds.has(candidate.id) && first.score - candidate.score <= 0.2 && documents.has(candidate.id) && sameLyricWork(source, documents.get(candidate.id)!))
    if (!alternative) return false
    candidates.splice(candidates.indexOf(alternative), 1)
    candidates.unshift(alternative)
    return true
}
