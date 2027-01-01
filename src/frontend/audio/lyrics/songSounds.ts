// Songs in languages that are written in many ways, found by how they sound.
import { scriptOf, soundOf } from "../../ai/text/sound"
import { SoundSearch } from "../../ai/text/SoundSearch"
import type { LyricDocument } from "./songRecognition"

export interface SongSound {
    score: number // how much more of it was heard than any song would have by chance
    excerpt: string
}

const PART_WORDS = 15 // about as much as is heard at a time
const MIN_LETTERS = 30 // of a script, for a song to be in it
const MAX_CHANGED = 200 // songs edited since the library was read, before it is read again

// What fits by chance, in letters: more when more was said. Tried on six hours of services.
const CHANCE = 4
const CHANCE_PER_LETTER = 0.1
const MAX_LETTERS = 130

interface Library {
    search: SoundSearch
    songs: { id: string; parts: string[] }[]
}

function read(documents: LyricDocument[], script: NonNullable<ReturnType<typeof scriptOf>>): Library {
    const letters = new RegExp(script.letters.source, "gu")
    const songs = documents
        .filter(({ text }) => (text.match(letters)?.length || 0) >= MIN_LETTERS)
        .map(({ id, text }) => {
            const words = text.split(/\s+/).filter(Boolean)
            const parts = Array.from({ length: Math.ceil(words.length / PART_WORDS) }, (_, i) => words.slice(i * PART_WORDS, (i + 1) * PART_WORDS).join(" "))
            return { id, parts }
        })
    return { search: new SoundSearch(songs, script), songs }
}

export class SongSounds {
    private documents: Map<string, LyricDocument>
    // Reading thousands of songs takes a while, so what was read is kept when a few of them change.
    private read: Map<string, string>
    private libraries: Map<string, Library>
    private changed = new Map<string, Library>()

    constructor(documents: LyricDocument[], previous?: SongSounds) {
        this.documents = new Map(documents.map((doc) => [doc.id, doc]))
        const isKept = previous && documents.filter(({ id, text }) => previous.read.get(id) !== text).length <= MAX_CHANGED
        this.read = isKept ? previous.read : new Map(documents.map(({ id, text }) => [id, text]))
        this.libraries = isKept ? previous.libraries : new Map()
    }

    /** Every song that was heard in this. Singing is slow, so a few seconds of it are seldom enough to tell. */
    hear(said: string): Map<string, SongSound> {
        const script = scriptOf(said)
        if (!script) return new Map()
        if (!this.libraries.has(script.name))
            this.libraries.set(
                script.name,
                read(
                    [...this.read].map(([id, text]) => ({ id, title: "", text })),
                    script
                )
            )
        if (!this.changed.has(script.name))
            this.changed.set(
                script.name,
                read(
                    [...this.documents.values()].filter((doc) => !this.isRead(doc.id)),
                    script
                )
            )

        const chance = CHANCE + CHANCE_PER_LETTER * Math.min(MAX_LETTERS, soundOf(said, script).length * script.weight)
        const heard = new Map<string, SongSound>()
        const add = ({ search, songs }: Library, isIn: (id: string) => boolean) => {
            for (const match of search.findAll(said)) {
                const { id, parts } = songs[match.text]
                const score = match.score - chance
                if (score > (heard.get(id)?.score || 0) && isIn(id)) heard.set(id, { score, excerpt: parts[match.part] })
            }
        }
        add(this.libraries.get(script.name)!, (id) => this.isRead(id))
        add(this.changed.get(script.name)!, () => true)
        return heard
    }

    private isRead(id: string) {
        return this.documents.has(id) && this.read.get(id) === this.documents.get(id)!.text
    }
}
