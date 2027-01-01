// Sound to the input of NeMo's models, such as Parakeet: mel bands, 100 frames a second, band by band.
// A port of NeMo's AudioToMelSpectrogramPreprocessor.
import { transform } from "./lyricsFeatures"

const FRAME = 400
const STEP = 160
const SIZE = 512
const HALF = SIZE / 2

// Slaney's mel scale: even steps up to 1 kHz, even ratios above it.
const mel = (hz: number) => (hz < 1000 ? (hz * 3) / 200 : 15 + (Math.log(hz / 1000) * 27) / Math.log(6.4))
const hertz = (at: number) => (at < 15 ? (at * 200) / 3 : 1000 * Math.exp(((at - 15) * Math.log(6.4)) / 27))
const banks = new Map<number, { from: number; weights: number[] }[]>()
function bankOf(bands: number) {
    const known = banks.get(bands)
    if (known) return known
    const edges = Array.from({ length: bands + 2 }, (_, i) => hertz((mel(8000) * i) / (bands + 1)))
    const bank = Array.from({ length: bands }, (_, band) => {
        const [low, middle, high] = edges.slice(band, band + 3)
        const weights = Array.from({ length: HALF + 1 }, (_, bin) => {
            const hz = (bin * 8000) / HALF
            return (Math.max(0, Math.min((hz - low) / (middle - low), (high - hz) / (high - middle))) * 2) / (high - low)
        })
        const from = Math.max(
            0,
            weights.findIndex((weight) => weight > 0)
        )
        return {
            from,
            weights: weights.slice(from).filter((weight) => weight > 0)
        }
    })
    banks.set(bands, bank)
    return bank
}
const shape = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)))

/** Fills `room` frames; what the sound does not reach stays zero, and `frames` says how many it does. */
export function melFeatures(samples: Float32Array, room: number, bands: number): { data: Float32Array; frames: number } {
    const bank = bankOf(bands)
    const frames = Math.min(room, Math.floor(samples.length / STEP))
    const data = new Float32Array(bands * room)
    const re = new Float64Array(SIZE)
    const im = new Float64Array(SIZE)
    for (let frame = 0; frame < frames; frame++) {
        re.fill(0)
        for (let i = 0; i < FRAME; i++) {
            const at = frame * STEP - FRAME / 2 + i
            if (at >= 0 && at < samples.length) re[i] = (samples[at] - (at ? 0.97 * samples[at - 1] : 0)) * shape[i]
        }
        transform(re, im)
        for (let band = 0; band < bands; band++) {
            const { from, weights } = bank[band]
            let sum = 0
            for (let i = 0; i < weights.length; i++) sum += weights[i] * (re[from + i] ** 2 + im[from + i] ** 2)
            data[band * room + frame] = Math.log(sum + 2 ** -24)
        }
    }
    for (let band = 0; band < bands; band++) {
        const row = data.subarray(band * room, band * room + frames)
        let mean = 0
        let square = 0
        for (const value of row) mean += value
        mean /= frames
        for (const value of row) square += (value - mean) ** 2
        const scale = 1 / (Math.sqrt(square / Math.max(1, frames - 1)) + 1e-5)
        for (let i = 0; i < frames; i++) row[i] = (row[i] - mean) * scale
    }
    return { data, frames }
}
