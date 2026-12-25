import { pinnedModelSetup } from "./pinnedModel"

// Letters sung over a full band: mrfakename/w2v-bert-2.0-music-lyrics-ctc (MIT), many languages,
// converted to ONNX by the ytm lyrics player project (MIT).
export const LyricsFollowerSetupManager = pinnedModelSetup(
    "lyrics-follower",
    "Lyrics follower model",
    "https://huggingface.co/redbaty/ytm-lyrics-aligner/resolve/5a75dac46091289a9040ac88fca5cf288ea85699",
    [
        { file: "vocab.json", sha256: "d5cfe4824d661f406b027e7ffcaa0847de938a0590fb78f148862c1d53309b27" },
        { file: "aligner-fp16.onnx", sha256: "05d54d9d5bca107be92d3751833d0603e6ac26890e06185490f94e41ff4836d6" }
    ],
    "openvino"
)
