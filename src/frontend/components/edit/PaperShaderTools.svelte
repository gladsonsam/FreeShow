<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import type { PaperShaderItem, ShaderValue } from "../../../types/Effects"
    import { translateText } from "../../utils/language"
    import T from "../helpers/T.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../inputs/MaterialCheckbox.svelte"
    import MaterialColorInput from "../inputs/MaterialColorInput.svelte"
    import MaterialDropdown from "../inputs/MaterialDropdown.svelte"
    import MaterialNumberInput from "../inputs/MaterialNumberInput.svelte"
    import { createPaperShader, exportShaderSnippet, getPaperShader, getShaderControls, normalizeShaderParams, paperShaders } from "../output/effects/paperShaders"
    import EditValues from "./tools/EditValues.svelte"
    import type { EditBoxSection } from "./values/boxes"
    import { parseShaderSnippet } from "../output/effects/shaderSnippet"

    export let item: PaperShaderItem
    const dispatch = createEventDispatcher()
    $: definition = getPaperShader(item.shader)
    $: controls = getShaderControls(item.shader)
    $: params = definition ? normalizeShaderParams(item.shader, item.params) : {}
    $: mainControls = controls.filter((c) => !["speed", "frame", "fit", "scale", "rotation", "originX", "originY", "offsetX", "offsetY", "worldWidth", "worldHeight"].includes(c.key))
    $: sizingControls = controls.filter((c) => ["fit", "scale", "rotation", "originX", "originY", "offsetX", "offsetY", "worldWidth", "worldHeight", "frame"].includes(c.key))
    $: snippet = exportShaderSnippet(item)
    let code = ""
    let previousSnippet = ""
    let codeError = ""
    $: if (snippet !== previousSnippet) {
        previousSnippet = snippet
        code = snippet
        codeError = ""
    }
    $: sections = {
        position: { name: "shader.position", noReset: true, inputs: sizingControls.map((control) => [{ id: control.key, type: control.options ? "dropdown" : "number", value: control.value, values: { label: control.label, min: control.min, max: control.max, step: control.step, ...(control.options ? { options: control.options.map((value) => ({ value, label: `shader.option_${value}` })) } : {}) } }]) },
        code: { name: "shader.code", noReset: true, inputs: [[{ id: "snippet", type: "textarea", value: "", values: { label: "shader.code" } }]] }
    } as Record<string, EditBoxSection>

    function sectionChanged(input: { id: string; values: { value: ShaderValue } }) {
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
    function getColors(value: ShaderValue) {
        return Array.isArray(value) ? value : []
    }
    function colorChanged(index: number, color: string) {
        const colors = [...(params.colors as string[])]
        colors[index] = color
        change("colors", colors)
    }
    function replaceShader(id: string) {
        // Preserve layer visibility and crop metadata when replacing its contents.
        dispatch("change", { ...item, ...createPaperShader(id), paused: false })
    }
</script>

<div class="shader-tools">
    <MaterialDropdown label="shader.type" value={item.shader} options={paperShaders.map((shader) => ({ value: shader.id, label: translateText(shader.label) }))} on:change={(e) => replaceShader(e.detail)} />
    {#if definition}
        {#if definition.animated !== false}
            <MaterialCheckbox label="shader.animate" checked={!item.paused} on:change={(e) => dispatch("change", { ...item, paused: !e.detail })} />
            <MaterialNumberInput label="edit.speed" value={Number(params.speed)} min={-5} max={5} step={0.01} showSlider sliderValues={{ min: -2, max: 2, step: 0.01 }} on:change={(e) => change("speed", e.detail)} />
        {/if}
        {#each mainControls as control (control.key)}
            {#if Array.isArray(control.value)}
                {@const colors = getColors(params[control.key])}
                <div class="colors">
                    {#each colors as color, i}
                        <div class="color-row">
                            <MaterialColorInput label={`${translateText("edit.color")} ${i + 1}`} value={color} allowOpacity on:input={(e) => colorChanged(i, e.detail)} />
                            <MaterialButton
                                icon="remove"
                                title="actions.remove"
                                disabled={colors.length <= 1}
                                on:click={() =>
                                    change(
                                        control.key,
                                        colors.filter((_, index) => index !== i)
                                    )}
                            />
                        </div>
                    {/each}
                    <MaterialButton icon="add" disabled={colors.length >= (control.maxColors || 10)} on:click={() => change(control.key, [...colors, "#ffffff"])}><T id="shader.add_color" /></MaterialButton>
                </div>
            {:else if control.options}
                <MaterialDropdown label={control.label} value={String(params[control.key])} options={control.options.map((value) => ({ value, label: translateText(`shader.option_${value}`) }))} on:change={(e) => change(control.key, e.detail)} />
            {:else if typeof control.value === "boolean"}
                <MaterialCheckbox label={control.label} checked={Boolean(params[control.key])} on:change={(e) => change(control.key, e.detail)} />
            {:else if typeof control.value === "number"}
                <MaterialNumberInput label={control.label} value={Number(params[control.key])} min={control.min} max={control.max} step={control.step} showSlider on:change={(e) => change(control.key, e.detail)} />
            {:else if control.key.startsWith("color")}
                <MaterialColorInput label={control.label} value={String(params[control.key])} allowOpacity on:input={(e) => change(control.key, e.detail)} />
            {/if}
        {/each}
        <EditValues {sections} item={{ ...params, snippet: code }} on:change={(e) => sectionChanged(e.detail)} />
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
