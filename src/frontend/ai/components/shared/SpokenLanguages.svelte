<script lang="ts">
    import { SPEECH_MODELS, speechModel } from "../../../../types/ai/speechModels"
    import { Main } from "../../../../types/IPC/Main"
    import Icon from "../../../components/helpers/Icon.svelte"
    import T from "../../../components/helpers/T.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import MaterialDropdown from "../../../components/inputs/MaterialDropdown.svelte"
    import MaterialToggleSwitch from "../../../components/inputs/MaterialToggleSwitch.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { requestMain } from "../../../IPC/main"
    import { ai, mediaDownloads, sttBeside } from "../../../stores"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { isExperimental, languageName, languageNames, languageOptions, languagesWithoutBible, modelsToDownload, setCustomModels, setLanguages, unheardLanguages } from "../../stt/spokenLanguages"
    import { modelsReady, resolveSttEngine } from "../../stt/stt"

    $: languages = $ai.stt?.languages || []
    $: engine = $ai.stt?.engine || resolveSttEngine()
    $: beside = $ai.stt?.beside || ""
    // an engine that was chosen before there were languages to choose stays as it is
    $: custom = $ai.stt?.customModels ?? (!languages.length && !!$ai.stt?.engine)

    // LANGUAGES

    const allLanguages = languageOptions()
    const optionsWithout = (others: string[]) => allLanguages.filter(({ value }) => !others.includes(value))

    function setLanguage(index: number, code: string) {
        const next = [...languages]
        if (code) next[index] = code
        else next.splice(index, 1)
        void setLanguages(next)
    }

    // ENGINES

    const describe = (ids: string[]) => (ids.length > 3 ? translateText("ai.languages_count").replace("{}", ids.length.toString()) : languageNames(ids))
    const toOption = ({ id, name, languages, megabytes }: (typeof SPEECH_MODELS)[number]) => ({ value: id, label: name, data: `${describe(languages)} · ${formatSize(megabytes)}` })
    const engineOptions = SPEECH_MODELS.map(toOption)
    const besideOptions = SPEECH_MODELS.filter((model) => model.beside).map(toOption)

    function updateValue(key: "engine" | "beside", value: string) {
        ai.update((a) => ({ ...a, stt: { ...a.stt, customModels: true, [key]: value } }))
    }

    function formatSize(megabytes: number) {
        return megabytes < 1000 ? `${megabytes} MB` : `${(megabytes / 1000).toFixed(1)} GB`
    }

    // STATUS

    type Status = { ready: boolean; unsupported?: boolean }
    let status: Record<string, Status> = {}
    $: models = modelsToDownload(engine, beside)
    $: missing = models.filter(({ id }) => status[id] && !status[id].ready && !status[id].unsupported)
    $: unsupported = models.filter(({ id }) => status[id]?.unsupported)
    $: isChecked = models.every(({ id }) => status[id])
    $: modelIds = models.map(({ id }) => id).join(" ")
    $: if (modelIds) void getStatus(modelIds.split(" "))

    async function getStatus(ids: string[]) {
        for (const id of ids) {
            const result = await requestMain(Main.AI_GET_STATUS, { engineId: id })
            status = { ...status, [id]: result?.[id] || { ready: false } }
        }
    }

    // DOWNLOAD

    let downloading = ""
    $: isDownloading = !!downloading || models.some(({ id }) => $mediaDownloads.get(id)?.status === "downloading")
    $: download = $mediaDownloads.get(downloading)
    $: percent = download?.total ? ` ${Math.min(100, Math.floor((download.progress / download.total) * 100))}%` : ""
    async function downloadMissing() {
        if (isDownloading) return
        for (const { id, name } of missing) {
            downloading = id
            const isDone = await requestMain(Main.AI_SETUP, { action: "download", engineId: id }, undefined, 60 * 60 * 1000)
            await getStatus([id])
            if (!isDone) {
                newToast(`${name}: ${translateText("error.download")}`)
                break
            }
        }
        downloading = ""
        modelsReady.update((count) => count + 1)
    }

    // HINTS

    $: unheard = unheardLanguages(languages, engine, beside)
    $: experimental = languages.filter((code) => isExperimental(code, engine, beside) && !unheard.includes(code))
    $: withoutBible = languagesWithoutBible(languages)
</script>

{#each languages as code, i (code)}
    <MaterialDropdown label={i ? "ai.other_language" : "ai.main_language"} options={optionsWithout(languages.filter((other) => other !== code))} value={code} allowEmpty on:change={(e) => setLanguage(i, e.detail)} />
{/each}
{#key languages.length}
    <MaterialDropdown label={languages.length ? "ai.add_language" : "ai.spoken_languages"} options={optionsWithout(languages)} value="" on:change={(e) => setLanguage(languages.length, e.detail)} />
{/key}
{#if !languages.length}<Tip type="info" value="ai.spoken_languages_hint" top={8} bottom={8} />{/if}

{#if languages.length || custom}
    <div class="models">
        {#each models as { id, name, megabytes } (id)}
            {@const heard = languages.filter((language) => speechModel(id)?.languages.includes(language) && (id === engine || !speechModel(engine)?.languages.includes(language)))}
            <div class="model">
                <Icon id={status[id]?.ready ? "check" : status[id]?.unsupported ? "warning" : "download"} white={!status[id]?.ready} />
                <p>{name}</p>
                <span>{heard.length ? languageNames(heard) : id === "quick-listening" ? translateText("ai.quick_listening") : ""}</span>
                <span class="size">{downloading === id ? percent || "..." : status[id]?.ready ? translateText("ai.model_ready") : formatSize(megabytes)}</span>
            </div>
        {/each}
    </div>

    {#if isChecked && missing.length}
        <MaterialButton variant="outlined" icon="download" disabled={isDownloading} style="width: 100%;" on:click={downloadMissing}>
            <T id="ai.download_models" />&nbsp;({formatSize(missing.reduce((sum, { megabytes }) => sum + megabytes, 0))})
        </MaterialButton>
    {/if}
{/if}

<div class="hints">
    {#key [unheard, experimental, withoutBible, unsupported, $sttBeside.error].join("|")}
        {#if unsupported.length}<Tip type="warning" value="{unsupported.map(({ name }) => name).join(', ')}: {translateText('ai.model_unsupported')}" top={8} />{/if}
        {#if $sttBeside.error && beside}<Tip type="warning" value="{speechModel(beside)?.name}: {$sttBeside.error}" top={8} />{/if}
        {#if unheard.length}<Tip type="warning" value="{languageNames(unheard)}: {translateText('ai.language_unheard')}" top={8} />{/if}
        {#if experimental.length}<Tip type="info" value="{languageNames(experimental)}: {translateText('ai.language_experimental')}" top={8} />{/if}
        {#each withoutBible as code}<Tip type="info" value="{languageName(code)}: {translateText('ai.language_without_bible')}" top={8} />{/each}
    {/key}
</div>

<MaterialToggleSwitch label="ai.choose_models" checked={custom} on:change={(e) => setCustomModels(e.detail)} style="margin-top: 8px;" />
{#if custom}
    <MaterialDropdown label="ai.engine" options={engineOptions} value={engine} on:change={(e) => updateValue("engine", e.detail)} />
    <MaterialDropdown label="ai.second_model" options={besideOptions.filter(({ value }) => value !== engine)} value={beside === engine ? "" : beside} allowEmpty on:change={(e) => updateValue("beside", e.detail)} />
{/if}

<style>
    .models {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 10px 12px;
        background-color: var(--primary-darkest);
    }
    .model {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 0.9em;
    }
    .model span {
        opacity: 0.6;
    }
    .hints {
        /* a long hint does not make the popup wider */
        width: 0;
        min-width: 100%;
    }
    .size {
        margin-left: auto;
    }
</style>
