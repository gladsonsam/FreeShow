import { pinnedModelSetup } from "./pinnedModel"

// Letters sung over a full band: mrfakename/w2v-bert-2.0-music-lyrics-ctc (MIT), many languages,
// converted to ONNX by the ytm lyrics player project (MIT).
export const LyricsFollowerSetupManager = pinnedModelSetup(
    "lyrics-follower",
    "Lyrics follower model",
    "https://huggingface.co/redbaty/ytm-lyrics-aligner/resolve/5a75dac46091289a9040ac88fca5cf288ea85699",
    [
        { file: "vocab.json", sha256: "d5cfe4824d661f406b027e7ffcaa0847de938a0590fb78f148862c1d53309b27" },
        { file: "aligner-int8.onnx", sha256: "5bb8ae0e6ce301e366514c2210912d5454fd4e8433c76084d3932a1f1e481c20" }
    ],
    "onnxruntime"
)
