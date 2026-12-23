import { LyricIndex } from "./songRecognition"
export interface LyricSlide {
    id: string
    layoutId: string
    index: number
    text: string
}
export interface LyricSlideMatch extends LyricSlide {
    score: number
    ambiguous: boolean
    alternatives: number[]
}
// Pure layout expansion shared by recorded-audio replay and the renderer. Never edits a show.
export function lyricSlides(show: any, layoutId = show?.settings?.activeLayout): LyricSlide[] {
    const result: LyricSlide[] = []
    const text = (slide: any) =>
        (slide?.items || [])
            .filter((i: any) => i.type === "text")
            .flatMap((i: any) => i.lines || [])
            .map((line: any) => (line.text || []).map((p: any) => p.value || "").join(""))
            .join("\n")
    for (const entry of show?.layouts?.[layoutId]?.slides || []) {
        if (!entry || !show.slides?.[entry.id]) continue
        result.push({ id: entry.id, layoutId, index: result.length, text: text(show.slides[entry.id]) })
        for (const child of (show.slides[entry.id].children || []).flat()) {
            if (show.slides[child]) result.push({ id: child, layoutId, index: result.length, text: text(show.slides[child]) })
        }
    }
    return result
}
export function matchLyricSlide(text: string, slides: LyricSlide[], anchor?: number): LyricSlideMatch | null {
    const index = new LyricIndex(slides.map((s) => ({ id: String(s.index), title: "", text: s.text })))
    const ranked = index.search(text)
    if (!ranked.length) return null
    const tied = ranked.filter((r) => ranked[0].score - r.score < 0.03)
    const chosen = anchor === undefined ? ranked[0] : [...tied].sort((a, b) => Math.abs(Number(a.id) - anchor) - Math.abs(Number(b.id) - anchor))[0]
    const slide = slides.find((s) => s.index === Number(chosen.id))
    return slide ? { ...slide, score: chosen.score, ambiguous: tied.length > 1, alternatives: tied.map((c) => Number(c.id)) } : null
}
