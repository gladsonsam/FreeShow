import { isOnnxruntimePlatformSupported } from "../onnxruntime"
import { isOpenvinoPlatformSupported } from "../openvino"
import { pinnedModelSetup, type SpeechRuntime } from "./pinnedModel"

// Models that hear a few languages well, each pinned to one revision with every file checked.
// What they are called and which languages they hear is in types/ai/speechModels.

/**
 * @property decoder missing when the encoder gives the letters itself
 */
export interface SpeechFiles {
    runtime: SpeechRuntime
    encoder: string
    decoder?: string
}
interface LanguageModel {
    url: string
    files: SpeechFiles
    pinned: { file: string; sha256: string }[]
}

// Koyal by Adalat AI (CC-BY-4.0): revision, encoder, the same in whole numbers, decoder, vocabulary
const KOYAL: Record<string, [string, string, string, string, string]> = {
    hi: ["7430294230d0eb468efaba028bf410226a8c5ca4", "f88d1bd93bd8e74ab26d769f0e742d7ac681137c6bec83c4d89e929cfc81447b", "105864927eba071e4974397d7034921f053ee96083a6a56a6a06160ef99612c2", "652eb04bfcb5e627c137aa012a477096aa5ad6bba9574d6fd4cb45cf9a0e9a03", "2b079c26dfcb4e9246f9703f1f16aff11b1abd2950d28ca1d9af5a1cd79d6e54"],
    kn: ["6ec535ac40b50f7046f17fa1f5eea32360acdefd", "4c0f6b85f2b25690f1ef63d7015f87b7b7807c20605736355adabd914c7fb8da", "2e42e3a35d9888a8a129d0df78a95ea05ee126846f599f3aa8daa9a1094ea68b", "3edb7f7eecd1a3e5161b0706d68e59f036e3d56a2c7a55b21ff3cc24f24b062e", "83e5289dfd84f12881c8f8093b3d62a7c34d28b1bdd0b57fe8b18aeebd7daa6a"],
    ml: ["ed18dec018d95dd099ce22dbd6e951dd1e28bf55", "15d9c584f8d2202554d45c4ba3b4a70c28f82298f0e07770827234f388e93a2f", "ad348c42d49b500fd6b46b2bc895827adb596d484af7939964ec2ece46cab431", "c87008adb979379d2196af64f9d4e717f17397c8fd85cc064863ba9bf1a6d872", "c2db7814441179ee8eb587120d9449fc398971b3197aa53136e0f104625ebfa4"],
    ta: ["7770d30df8f11f6a9ecd2550defd94e05e3a6522", "cff366e0362baf0949e7d05a52e22049f74cda864530b37a773b029d7818d746", "48ff7061855d81f463da7fe89bd3a779c4755d399f942c26728686b1ce254204", "13493c3a72be7576eed1440b708b9713f550752895508c2bac796107c18af93d", "784ebbc1ac5438cbee8ee9462fd8c551bc4493022e64ef7a98eeacf5aca67747"],
    te: ["0b92030b0a224cbdbfc55991cbe2be50eb1a7e67", "032216512d3a2cd52f285eb6814125410561a45ff6631dc2aecc6a5375aafc30", "7a5096eb834ba6b220cf30e4ec55fae7987e767e2df891864c715c2fbe04dfd8", "c784bced8585dacb387156ae58764852d9e5e35efcdb17002fcc7894fb478a0c", "2f915352a1589f34af9251801804b43c558f429504b9c42c56d2d71d4eafcea0"]
}

// IndicConformer by AI4Bharat (MIT), converted by OpenVoiceOS: revision, weights, vocabulary
const INDIC: Record<string, [string, string, string]> = {
    bn: ["46053d8f1c1b1ed12eb1b34f3f7ccf8512fb08b1", "e7b7c69ba921f08633732769ee59cb9e29cd8273b4371aef5d7c59f39e6ea9d7", "0d9b40979a36302b1e673fe45d90c81bc3f0a82882988b32ae004b866e30290a"],
    brx: ["ed5d8a38181a37ef021bf4c14635c07b1c1bb5ac", "12f7b2cda2c23829604b0d694b27329a037a0432097c81de3f7778fafbbf24d1", "25b526d41c3fabf569dc88d3393ceb4422219d9d736ae038026d19c30bf82c57"],
    doi: ["c2ebc38efc6653569a6152a72fd2b8493929e192", "948dede4602156b67f039ec3475f6c219d07c095fd21ed94642e0881df8d2eb3", "6f004681e82ffee9e75fe35e110f702cd077c56479fdb3db57de5393ab0e9ff0"],
    gu: ["2042e7df6f2cbcffc4c1046b2122da77ad5d8ceb", "17c95e500e32a6e0c3ce37c97ec18654f68c03560483310a91ee95566bfa5e9b", "9cee681162ec8fad9a5c359f2fb62e8f48b8a59917c3630b007cc84e2d9f5d0d"],
    hi: ["8960b8611af5b8c375d442d52907360176410c8b", "a0338251d4a7d7e6e2add39ddaff009c7cc97d9f569ae3df4cc31bc31aab40fb", "152e58dc9469feb8f74fb006245616ad7cd91b3f7a5ace72ec53f970db10c981"],
    kn: ["55b6f618ade2fc7cf8127f1c6778ea069961fb8c", "bc36f7a3aac377d6f7e6972bd5e082c862f46bad9cc5a51dd1931a2d230fdcb5", "824b76f9295353912cc416dbf3c85d111ab397a2813108c7c171e9d75233b4cf"],
    kok: ["a7c75f5add005d99ee5d22cb537c6afcbc0edf75", "a430b89dcb7e27a82fde337748d793ea6013c6ccae6296ea711f2bda44abaabb", "e10140f1ab3ad290c3628286b1521c6807232bdd37ab75e61283a5d76e9c7d65"],
    ks: ["c28e0a4737d0e901c769e83ab9df63a9d2856384", "221338e42411a543e1ed554d4bfd0aeb0da9315f88faac2f2e36a352a18033d3", "017ccdbd1a89e6208747f5922b7a217fb70180744cc8bcc7b1abc4b575ee424c"],
    mai: ["86a6cad8c4dd9286d7bc3abfb2979dee7a1a9c6c", "e769a5d19d24e6d38f1fcc75fbf571e149a8219fee9e87a124ae1ef50d247d03", "4e2fa6e9b0cbd22f221463f591bb190cd3901a364ca17a355db46f89a3f46f04"],
    ml: ["e3c79c0a33835432119fd27bf7d53a40138a6401", "7f4b93490adc0f3407da7f2407d6f885f339403407730dc28fafaebdbd6b05c9", "6b025c3055708763a952d21b73556ed02c9abd88cc706ff42e3cb94a984bdb88"],
    mr: ["b738dbf822f12c57ae8d9ea46c9fa9a52f977060", "cf1608bcb39e99d388f12e777e549ae3a92b1176cac416dd805c8f661e7395fa", "1fa2b1c57360011169a4c47d987b41662ab1187c11fcbfa2af2bd827560b2f65"],
    ne: ["5b29dcf7cf27dfc6dbd2e5d2f72583cb9001ddb6", "bdf5ff1f8b8dab3a162e8f7bf571fe57e8ebc5c86f796e91f3fbf405a84b5b32", "97d1001258ae296946245cc69fc75780273db0b663fc55ccd9a36047ee134ec0"],
    or: ["d22557deb8610706dcd841b10ff5edeab9ec4b64", "54b630cd863d79aafc5f6178a5cd9eb854b76f197c626a7ce4a933eb4d37f48f", "5d0dd452e34581c34f5636ed1860c2ef086988bc837570e0805045101cef9130"],
    pa: ["a02bd2a0b75d41bd26c9f1e6d7e520a8f83f468d", "4775a37df2e28fd3eba9408634bf8db5753ecf6413a643e2b2db021a6de63da2", "cbb79178191b99c2924da969ae3db3e97213c2da33a6ac7f013dd40f78fd20ce"],
    sa: ["954bbd69a518c58642d35279acdd47b771e2453e", "8ca8c12da72df777bf421562bc3d530edfbe44a66ee3a12a8e1dbce895cd0f59", "9ebf64d9aa78cae341690a55ea383b4e35643bdd7fb9d035809f49c89a860c3f"],
    sat: ["cabdeaf695731527211b7feffca6b3954327b491", "089efd897be0a20fe99d9ab067ac084928af1e358731bc340098efa3fb785adc", "32e2cc578d16204d6f7508adf74c6c75a0e3352c6adf519e44426c360d29240c"],
    ta: ["10e43940d12106763c3aebe1922b70d37fc0c6fd", "abdbaeb8976b3945c475c6a0d8a285c1b276e03381d89b76c83bc1b526ed7997", "f5a7955261f7eb7156521eecaf17a89521a507d2b740a3a60a2e6f6fb9b3ad36"],
    te: ["d952dec2a1d256a1569cdfc9a9615cba05a1a2e3", "1339480ac6d25a25c044b372a6ade4b67122e2bf4287ec7aac7149f9e291b703", "dc0b7bbb9eca8d3c8aebf1eb86e3144c90d692b4008cf5a32d46437b942b23ac"],
    ur: ["c93610bb4c08642b1e48b6f17b2141d5446898fc", "55207890f16c57a1e0abcdec4434e977a2bd8ce64a41906c150efa821e9c719b", "9ff846180aaf3aa1821dd04a4eaee49c08660d83a56a3760e4ae7a08f0ae50dd"]
}
const INDIC_GRAPH = "3ed6bfab7afc58a7b6924c6f45c060c75e7d45172dd624e51c38482f882514cc" // the same for all of them

// OpenVINO where it can use the graphics of an Intel processor, which leaves the processor free.
// Everywhere else ONNX Runtime, which is quickest with the smaller files in whole numbers.
const runtime: SpeechRuntime = process.platform === "win32" && isOpenvinoPlatformSupported() ? "openvino" : "onnxruntime"
export const isLanguageModelSupported = () => runtime === "openvino" || isOnnxruntimePlatformSupported()

const MODELS: Record<string, LanguageModel> = {
    // Omnilingual CTC 300M v2 by Meta (Apache-2.0), converted by OpenVoiceOS. The first version writes
    // nonsense, and the one of the sherpa-onnx project is twice as quick but only comes as a .tar.bz2,
    // which older versions of Windows cannot open.
    omnilingual: {
        url: "https://huggingface.co/OpenVoiceOS-Model-Exports/omnilingual-asr-ctc-300m-onnx/resolve/98c94f141593f68cbd5f180d267ca9b8e92f2a3f",
        files: { runtime: "sherpa-onnx", encoder: "model.int8.onnx" },
        pinned: [
            {
                file: "tokens.txt",
                sha256: "7d99997ef207ff14c2cfe825f2aa037528ea250113cc3c6392bfe49326884ba6"
            },
            {
                file: "model.int8.onnx",
                sha256: "38a6cc569d46eb382f27d85b3208b883e834ff281b2057a606ec79e4ae501545"
            }
        ]
    }
}
for (const [language, [revision, half, whole, decoder, vocabulary]] of Object.entries(KOYAL)) {
    const [encoder, sha256] = runtime === "openvino" ? ["encoder-model.fp16.onnx", half] : ["encoder-model.int8.onnx", whole]
    MODELS[`koyal-${language}`] = {
        url: `https://huggingface.co/adalat-ai/koyal-${language}-120m-1.0-onnx/resolve/${revision}`,
        files: { runtime, encoder, decoder: "decoder_joint-model.onnx" },
        pinned: [
            { file: "vocab.txt", sha256: vocabulary },
            { file: "decoder_joint-model.onnx", sha256: decoder },
            { file: encoder, sha256 }
        ]
    }
}
for (const [language, [revision, weights, vocabulary]] of Object.entries(INDIC)) {
    MODELS[`indicconformer-${language}`] = {
        url: `https://huggingface.co/OpenVoiceOS-Model-Exports/ai4bharat-indicconformer-${language}-onnx/resolve/${revision}`,
        files: { runtime, encoder: "model.onnx" },
        pinned: [
            { file: "vocab.txt", sha256: vocabulary },
            { file: "model.onnx", sha256: INDIC_GRAPH },
            { file: "model.onnx_data", sha256: weights }
        ]
    }
}

export const LANGUAGE_MODELS = Object.keys(MODELS)
export const languageModel = (id: string): LanguageModel | undefined => MODELS[id]

const managers = new Map<string, ReturnType<typeof pinnedModelSetup>>()
export function languageModelSetup(id: string) {
    const model = MODELS[id]
    if (!model) return null
    let manager = managers.get(id)
    if (!manager) managers.set(id, (manager = pinnedModelSetup(id, "Speech model", model.url, model.pinned, model.files.runtime)))
    return manager
}
