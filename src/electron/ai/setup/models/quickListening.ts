import { pinnedModelSetup } from "./pinnedModel"

// NVIDIA Parakeet TDT 0.6b v2 (CC-BY-4.0) again, converted for graphics by Ilya Stupakov.
export const QuickListeningSetupManager = pinnedModelSetup(
    "quick-listening",
    "Quick listening model",
    "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/13288b36e8b7a7e90d46f10cae60d9c5ec7b1d45",
    [
        { file: "vocab.txt", sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d" },
        { file: "decoder_joint-model.onnx", sha256: "4ded50ac400a360b8a31eee9ea1598799a42ca94475aa997fb58ae41cc502276" },
        { file: "encoder-model.fp16.onnx", sha256: "3068105720c871cf31cf00230311fb545e0382c40f9c626d5308213ca75dd4a0" }
    ],
    "openvino"
)
