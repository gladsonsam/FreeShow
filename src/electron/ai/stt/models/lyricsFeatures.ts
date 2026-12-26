// Sound to the input of the lyrics model: 80 mel bands, 100 frames a second, joined in pairs.
// A port of the SeamlessM4T/w2v-BERT feature extractor (Kaldi filter banks, povey window).
const FRAME = 400
const STEP = 160
const SIZE = 512
const BANDS = 80
const HALF = SIZE / 2

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700)
const edges = Array.from({ length: BANDS + 2 }, (_, i) => mel(20) + ((mel(8000) - mel(20)) * i) / (BANDS + 1))
const bank = Array.from({ length: BANDS }, (_, band) => {
    const [low, middle, high] = edges.slice(band, band + 3)
    const weights = Array.from({ length: HALF + 1 }, (_, bin) => {
        const at = mel((bin * 8000) / HALF)
        return Math.max(0, Math.min((at - low) / (middle - low), (high - at) / (high - middle)))
    })
    const from = weights.findIndex((weight) => weight > 0)
    return { from, weights: weights.slice(from).filter((weight) => weight > 0) }
})
const shape = Float64Array.from({ length: FRAME }, (_, i) => Math.pow(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)), 0.85))
const cos = Float64Array.from({ length: HALF }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE))
const sin = Float64Array.from({ length: HALF }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE))
const swapped = Uint16Array.from({ length: SIZE }, (_, i) => parseInt(i.toString(2).padStart(9, "0").split("").reverse().join(""), 2))

export function transform(re: Float64Array, im: Float64Array) {
    for (let i = 0; i < SIZE; i++) {
        const j = swapped[i]
        if (j <= i) continue
        const saved = re[i]
        re[i] = re[j]
        re[j] = saved
    }
    im.fill(0)
    for (let length = 2; length <= SIZE; length *= 2) {
        const half = length / 2
        const skip = SIZE / length
        for (let start = 0; start < SIZE; start += length) {
            for (let k = 0; k < half; k++) {
                const a = start + k
                const b = a + half
                const x = re[b] * cos[k * skip] + im[b] * sin[k * skip]
                const y = im[b] * cos[k * skip] - re[b] * sin[k * skip]
                re[b] = re[a] - x
                im[b] = im[a] - y
                re[a] += x
                im[a] += y
            }
        }
    }
}

export function lyricsFeatures(samples: Float32Array): { data: Float32Array; frames: number } {
    const count = Math.floor((samples.length - FRAME) / STEP) + 1
    const frames = Math.ceil(count / 2)
    const data = new Float32Array(frames * 2 * BANDS)
    const re = new Float64Array(SIZE)
    const im = new Float64Array(SIZE)
    for (let frame = 0; frame < count; frame++) {
        re.fill(0)
        let mean = 0
        for (let i = 0; i < FRAME; i++) mean += samples[frame * STEP + i]
        mean /= FRAME
        let before = 0
        for (let i = 0; i < FRAME; i++) {
            const value = (samples[frame * STEP + i] - mean) * 32768
            re[i] = (i ? value - 0.97 * before : value * (1 - 0.97)) * shape[i]
            before = value
        }
        transform(re, im)
        for (let band = 0; band < BANDS; band++) {
            const { from, weights } = bank[band]
            let sum = 0
            for (let i = 0; i < weights.length; i++) sum += weights[i] * (re[from + i] ** 2 + im[from + i] ** 2)
            data[frame * BANDS + band] = Math.log(Math.max(sum, 1.192092955078125e-7))
        }
    }
    for (let band = 0; band < BANDS; band++) {
        let mean = 0
        let square = 0
        for (let frame = 0; frame < count; frame++) mean += data[frame * BANDS + band]
        mean /= count
        for (let frame = 0; frame < count; frame++) square += (data[frame * BANDS + band] - mean) ** 2
        const scale = 1 / Math.sqrt(square / (count - 1) + 1e-7)
        for (let frame = 0; frame < count; frame++) data[frame * BANDS + band] = (data[frame * BANDS + band] - mean) * scale
    }
    return { data, frames }
}
