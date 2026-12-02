<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import type { PaperShaderItem, ShaderValue } from "../../../types/Effects"
    import { translateText } from "../../utils/language"
    import T from "../helpers/T.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialColorInput from "../inputs/MaterialColorInput.svelte"
    import MaterialDropdown from "../inputs/MaterialDropdown.svelte"
    import { createPaperShader, exportShaderSnippet, getPaperShader, getShaderControls, normalizeShaderParams, paperShaders } from "../output/effects/paperShaders"
    import EditValues from "./tools/EditValues.svelte"
    import type { EditBoxSection } from "./values/boxes"
    import { parseShaderSnippet } from "../output/effects/shaderSnippet"

    export let item: PaperShaderItem
    const dispatch = createEventDispatcher()
    $: definition = getPaperShader(item.shader)
    $: controls = getShaderControls(item.shader)
    $: params = definition ? normalizeShaderParams(item.shader, item.params) : {}
    const sizingKeys = ["fit", "scale", "rotation", "originX", "originY", "offsetX", "offsetY", "worldWidth", "worldHeight", "frame"]
    $: colors = Array.isArray(params.colors) ? params.colors : []
    $: snippet = exportShaderSnippet(item)
    let code = ""
    let previousSnippet = ""
    let codeError = ""
    $: if (snippet !== previousSnippet) {
        previousSnippet = snippet
        code = snippet
        codeError = ""
    }
    function input(control: ReturnType<typeof getShaderControls>[number], showSlider = false) {
        return { id: control.key, type: control.options ? "dropdown" : typeof control.value === "boolean" ? "checkbox" : typeof control.value === "number" ? "number" : "color", value: control.value, values: { label: control.label, min: control.min, max: control.max, step: control.step, showSlider, allowOpacity: true, ...(control.options ? { options: control.options.map((value) => ({ value, label: `shader.option_${value}` })) } : {}) } }
    }
    $: sections = {
        default: { inputs: [...(definition?.animated !== false ? [[{ id: "animate", type: "checkbox", value: true, values: { label: "shader.animate" } }]] : []), ...controls.filter((c) => !Array.isArray(c.value) && !sizingKeys.includes(c.key)).map((c) => [input(c, typeof c.value === "number")])] },
        position: { name: "shader.position", noReset: true, inputs: controls.filter((c) => sizingKeys.includes(c.key)).map((c) => [input(c)]) },
        code: { name: "shader.code", noReset: true, inputs: [[{ id: "snippet", type: "textarea", value: "", values: { label: "shader.code" } }]] }
    } as Record<string, EditBoxSection>

    function sectionChanged(input: { id: string; values: { value: ShaderValue } }) {
        if (input.id === "animate") return dispatch("change", { ...item, paused: !input.values.value })
        if (input.id !== "snippet") return change(input.id, input.values.value)
        code = String(input.values.value)
        try {
            const imported = parseShaderSnippet(code)
            codeError = ""
            dispatch("change", { ...item, ...imported })
        } catch (e) {
            codeError = e instanceof Error && e.message.startsWith("shader.") ? e.message : "shader.invalid_snippet"
        }
    }

    function change(key: string, value: ShaderValue) {
        dispatch("change", { ...item, params: normalizeShaderParams(item.shader, { ...params, [key]: value }) })
    }
    function colorChanged(index: number, color: string) {
        const colors = [...(params.colors as string[])]
        colors[index] = color
        change("colors", colors)
    }
    function replaceShader(id: string) {
        dispatch("change", { ...item, ...createPaperShader(id), paused: false })
    }
</script>

<div class="shader-tools">
    <MaterialDropdown label="shader.type" value={item.shader} options={paperShaders.map((shader) => ({ value: shader.id, label: translateText(shader.label) }))} on:change={(e) => replaceShader(e.detail)} />
    {#if definition}
        {#if colors.length}
            {#each colors as color, i}
                <div class="color-row">
                    <MaterialColorInput label={`${translateText("edit.color")} ${i + 1}`} value={color} allowOpacity on:input={(e) => colorChanged(i, e.detail)} />
                    <MaterialButton
                        icon="remove"
                        title="actions.remove"
                        disabled={colors.length <= 1}
                        on:click={() =>
                            change(
                                "colors",
                                colors.filter((_, index) => index !== i)
                            )}
                    />
                </div>
            {/each}
            <MaterialButton icon="add" disabled={colors.length >= (definition.maxColors || 10)} on:click={() => change("colors", [...colors, "#ffffff"])}><T id="shader.add_color" /></MaterialButton>
        {/if}
        <EditValues {sections} item={{ ...params, animate: !item.paused, snippet: code }} on:change={(e) => sectionChanged(e.detail)} />
        {#if codeError}<p class="code-error" role="alert"><T id={codeError} /></p>{/if}
        <MaterialButton on:click={() => replaceShader(item.shader)}><T id="shader.reset" /></MaterialButton>
    {:else}
        <p role="status"><T id="shader.unsupported" /></p>
    {/if}
</div>

<style>
    .shader-tools {
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 100%;
    }
    .color-row {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .color-row :global(.colorpicker) {
        flex: 1;
    }
    .code-error {
        padding: 8px;
        color: var(--danger, #ff7777);
    }
</style>
