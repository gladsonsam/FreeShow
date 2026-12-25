import { pinnedModelSetup } from "./pinnedModel"

// NVIDIA Parakeet TDT 0.6b v2 (CC-BY-4.0), English only, converted by the sherpa-onnx project.
export const ParakeetSetupManager = pinnedModelSetup("parakeet", "Parakeet speech model", "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/resolve/c71fb9dd741f3f98f5149db796c59affd29341f3", [
    { file: "encoder.int8.onnx", sha256: "928beda4b0aeebed5f577a60d7047a798228073fc3d32782ed3e7526f5760353" },
    { file: "decoder.int8.onnx", sha256: "4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41" },
    { file: "joiner.int8.onnx", sha256: "77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428" },
    { file: "tokens.txt", sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d" }
])
