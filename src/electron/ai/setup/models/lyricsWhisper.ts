import { pinnedModelSetup } from "./pinnedModel"

export const LyricsWhisperSetupManager = pinnedModelSetup("lyrics-whisper", "Auto Lyrics singing model", "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-medium/resolve/8c31d28503847560985df21f90e14f0c736e075e", [
    { file: "medium-encoder.int8.onnx", sha256: "1c54582b4d829de0089f6cb63bbbdb3bf7555398bacaf855fbecf1a84dfd193e" },
    { file: "medium-decoder.int8.onnx", sha256: "595d00a338a365a7bfa0ca7f296cabc639583bef770ab6130df90f49a6412747" },
    { file: "medium-tokens.txt", sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126" }
])
