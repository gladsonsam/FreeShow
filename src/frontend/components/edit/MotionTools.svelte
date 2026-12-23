<script lang="ts">
    import { onDestroy } from "svelte"
    import type { MotionItem } from "../../../types/Effects"
    import { effects } from "../../stores"
    import { translateText } from "../../utils/language"
    import { mediaExtensions } from "../../values/extensions"
    import { clone } from "../helpers/array"
    import { hexToHSL, hslToHex } from "../helpers/color"
    import { history } from "../helpers/history"
    import Icon from "../helpers/Icon.svelte"
    import T from "../helpers/T.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialColorInput from "../inputs/MaterialColorInput.svelte"
    import MaterialFilePicker from "../inputs/MaterialFilePicker.svelte"
    import MaterialNumberInput from "../inputs/MaterialNumberInput.svelte"
    import MaterialToggleSwitch from "../inputs/MaterialToggleSwitch.svelte"
    import { createMotionItem, drawMotionBackground, motionAir, motionLooks, motionPalettes, photoLooks } from "../output/effects/motionBackground"

    export let effectId: string
    export let index: number
    export let item: MotionItem

    const palettes = Object.values(motionPalettes)
    const sliders = [
        { id: "speed", label: "edit.speed", max: 3 },
        { id: "size", label: "edit.size", min: 0.5, max: 2.5 },
        { id: "glow", label: "draw.glow", max: 1 },
        { id: "brightness", label: "filter.brightness", max: 1 }
    ]

    // changes show instantly, and are added as one undo step when done
    let before: any[] | null = null
    let timeout: NodeJS.Timeout | undefined
    function change(values: Partial<MotionItem>) {
        if (!before) before = clone($effects[effectId].items)
        setItems($effects[effectId].items.map((a, i) => (i === index ? { ...a, ...values } : a)))
        clearTimeout(timeout)
        timeout = setTimeout(save, 500)
    }

    function setItems(items: any[]) {
        effects.update((a) => {
            a[effectId].items = items
            return a
        })
    }

    function save() {
        clearTimeout(timeout)
        if (!before || !$effects[effectId]) return
        const data = clone($effects[effectId].items)
        setItems(before)
        before = null
        history({ id: "UPDATE", newData: { key: "items", data }, oldData: { id: effectId }, location: { page: "edit", id: "effect_key" } })
    }
    onDestroy(save)

    function setColor(color: string) {
        const { h, s } = hexToHSL(color)
        change({ colors: [hslToHex(h, s, 5), hslToHex(h, s, 27), color, hslToHex(h, s, 90)] })
    }

    $: isPhoto = photoLooks.includes(item.look)
    function setMedia(media: string) {
        change({ media, look: isPhoto === !!media ? item.look : media ? "natural" : "glory" })
    }

    const pick = (list: any[]) => list[Math.floor(Math.random() * list.length)]
    function surprise() {
        change({ look: pick(isPhoto ? photoLooks : motionLooks), colors: pick(palettes), air: pick(motionAir), seed: pick([...Array(50).keys()]), size: 0.8 + Math.random() * 0.8 })
    }

    // draw one at a time, as each look must be prepared the first time
    function thumbnail(canvas: HTMLCanvasElement, data: { look: string; colors: string[]; media?: string; i: number }) {
        let drawn = ""
        function update({ look, colors, media, i }: typeof data) {
            if (drawn === colors.join() + media) return
            drawn = colors.join() + media
            setTimeout(() => drawMotionBackground(canvas.getContext("2d")!, { ...createMotionItem(look), colors, media, brightness: 0.7 }, 20), i * 30)
        }
        update(data)
        return { update }
    }
</script>

<MaterialButton variant="outlined" style="width: 100%;" on:click={surprise}>
    <Icon id="autofill" white />
    <T id="motion.surprise" />
</MaterialButton>

<MaterialFilePicker label="motion.photo" value={item.media} filter={{ name: "Media files", extensions: mediaExtensions }} on:change={(e) => setMedia(e.detail)} allowEmpty />

{#if item.media}
    <div class="grid" style="--columns: 3;">
        {#each photoLooks as look, i}
            <button class:active={item.look === look} on:click={() => change({ look })}>
                <canvas width="192" height="108" use:thumbnail={{ look, colors: item.colors, media: item.media, i }} />
                <span>{translateText("motion." + look)}</span>
            </button>
        {/each}
    </div>
{/if}

<div class="grid" style="--columns: 3;">
    {#each motionLooks as look, i}
        <button class:active={item.look === look} on:click={() => change({ look })}>
            <canvas width="192" height="108" use:thumbnail={{ look, colors: item.colors, i }} />
            <span>{translateText("motion." + look)}</span>
        </button>
    {/each}
</div>

<div class="grid" style="--columns: 6;">
    {#each palettes as colors}
        <button class="palette" class:active={item.colors.join() === colors.join()} style="background: linear-gradient(135deg, {colors.join()});" on:click={() => change({ colors })} />
    {/each}
</div>

<MaterialColorInput label="edit.color" value={item.colors[2]} on:input={(e) => setColor(e.detail)} />
<MaterialColorInput label="motion.highlight" value={item.colors[3]} on:input={(e) => change({ colors: [...item.colors.slice(0, 3), e.detail] })} />

<p class="label"><T id="motion.particles" /></p>
<div class="chips">
    {#each motionAir as air}
        <button class:active={item.air === air} on:click={() => change({ air })}>{translateText(air === "none" ? "main.none" : "motion." + air)}</button>
    {/each}
</div>

{#each sliders as { id, label, min, max }}
    <MaterialNumberInput {label} value={item[id] * 100} min={(min || 0) * 100} max={max * 100} step={5} showSlider on:change={(e) => change({ [id]: e.detail / 100 })} />
{/each}
<MaterialNumberInput label="motion.variation" value={item.seed} max={50} showSlider on:change={(e) => change({ seed: e.detail })} />
<MaterialToggleSwitch label="motion.readable" checked={item.readable} on:change={(e) => change({ readable: e.detail })} />

<style>
    .grid {
        display: grid;
        grid-template-columns: repeat(var(--columns), 1fr);
        gap: 6px;
        padding: 8px 0;
    }

    /* override parent */
    button {
        position: relative;
        padding: 0 !important;
        border: none;
        border-radius: 4px;
        outline: 2px solid transparent;
        outline-offset: 1px;
        overflow: hidden;
        cursor: pointer;
        color: inherit;
        font: inherit;
        background-color: var(--primary-darkest);
    }
    button:hover {
        filter: brightness(1.2);
    }
    button.active {
        outline-color: var(--secondary);
    }

    canvas {
        display: block;
        width: 100%;
    }
    span {
        display: block;
        padding: 3px;
        font-size: 0.75em;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
    }

    .palette {
        height: 28px;
    }

    .label {
        padding: 8px 0 4px;
        font-size: 0.8em;
        opacity: 0.8;
    }
    .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding-bottom: 8px;
    }
    .chips button {
        flex: 1 0 auto;
        padding: 6px 5px !important;
        font-size: 0.75em;
        white-space: nowrap;
    }
</style>
