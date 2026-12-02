<script lang="ts">
    import type { Effect, EffectItem, PaperShaderItem } from "../../../../types/Effects"
    import { effects, hoveredEffectItem } from "../../../stores"
    import CanvasEffect from "./CanvasEffect.svelte"
    import PaperShader from "./PaperShader.svelte"

    export let effect: (Effect & { id?: string }) | undefined
    export let preview = false
    export let edit = false

    let items: any[]
    $: items = effect?.items || []
    $: highlightedIndex = edit ? $hoveredEffectItem : null
    $: style = `${effect?.style || ""};background: ${effect?.background || "transparent"};opacity: ${effect?.opacity ?? 1};`

    // Keep neighbouring Canvas effects in one canvas; shader canvases occupy
    // their exact position in the stack, including between traditional effects.
    function getLayers(items: EffectItem[]) {
        const layers: { index: number; shader?: PaperShaderItem; items: EffectItem[] }[] = []
        items.forEach((item, index) => {
            if (item.type === "paper_shader") {
                if (!item.hidden) layers.push({ index, shader: item as PaperShaderItem, items: [] })
            } else {
                const previous = layers[layers.length - 1]
                if (previous && !previous.shader) previous.items.push(item)
                else layers.push({ index, items: [item] })
            }
        })
        return layers
    }
    $: layers = getLayers(items)

    let pressed = false
    let movedIndex = -1
    function mousedown(itemIndex: number) {
        pressed = true
        movedIndex = itemIndex
    }

    function mouseup() {
        pressed = false
        movedIndex = -1
    }

    const basicMove = ["circle", "rectangle", "triangle", "galaxy", "sun", "lens_flare", "spotlight", "candle", "neon", "asset"]
    const verticalMove = ["aurora", "fog", "fireworks", "city", "grass", "rainbow"]

    function mousemove(e: any) {
        if (!pressed || movedIndex < 0) return

        const parentSlide = e.target?.closest(".slide")
        const center = e.target?.closest(".editArea")?.closest(".center")
        if (!parentSlide || !center) return

        const mouseX = e.clientX - parentSlide.offsetLeft - center.offsetLeft
        const mouseY = e.clientY - parentSlide.offsetTop - center.offsetTop

        const x = Math.max(0, mouseX / parentSlide.clientWidth)
        const y = Math.max(0, mouseY / parentSlide.clientHeight)

        effects.update((a) => {
            const item: any = a[effect?.id || ""].items[movedIndex]

            if (basicMove.includes(item.type)) {
                item.x = x
                item.y = y
            } else if (item.type === "wave") {
                if (item.side === "left") item.offset = x
                else if (item.side === "right") item.offset = 1 - x
                else if (item.side === "top") item.offset = y
                else item.offset = 1 - y
            } else if (verticalMove.includes(item.type)) {
                if (item.type === "fireworks" || item.type === "city") item.offset = 1 - y
                else item.offset = y
            }

            return a
        })
    }

    function getTopOffset(item: any) {
        if (item.type === "aurora") return item.offset ?? 0.2
        if (item.type === "fog") return item.offset ?? 0.3
        if (item.type === "fireworks") return 1 - (item.offset ?? 0.7)
        if (item.type === "city") return 1 - (item.offset ?? 0)
        if (item.type === "grass") return item.offset ?? 1
        if (item.type === "rainbow") return item.offset ?? 0.2
        return item.offset ?? 0.5
    }
</script>

<svelte:window on:mousemove={mousemove} on:mouseup={mouseup} />

<div class="effect" {style}>
    {#each layers as layer, i (i)}
        <div class="layer" style:opacity={highlightedIndex !== null && (layer.shader ? highlightedIndex !== layer.index : !layer.items.includes(items[highlightedIndex])) ? 0.7 : 1}>
            {#if layer.shader}
                <PaperShader item={layer.shader} {preview} showError={edit || preview} />
            {:else}
                <CanvasEffect items={layer.items} {preview} highlightedIndex={highlightedIndex === null ? null : layer.items.indexOf(items[highlightedIndex])} />
            {/if}
        </div>
    {/each}
</div>

<!-- move boxes -->
{#if edit}
    {#each items as item, i}
        {#if !item.hidden}
            {#if basicMove.includes(item.type)}
                <div class="mover" style="left: {item.x * 100}%;top: {item.y * 100}%;" on:mousedown={() => mousedown(i)}></div>
            {:else if item.type === "wave"}
                {#if item.side === "left" || item.side === "right"}
                    <div class="mover" style="left: {(item.side === 'left' ? item.offset : 1 - item.offset) * 100}%;width: 12px;height: 50px;" on:mousedown={() => mousedown(i)}></div>
                {:else}
                    <div class="mover" style="top: {(item.side === 'top' ? item.offset : 1 - item.offset) * 100}%;width: 50px;height: 12px;" on:mousedown={() => mousedown(i)}></div>
                {/if}
            {:else if verticalMove.includes(item.type)}
                <div class="mover" style="top: {getTopOffset(item) * 100}%;width: 50px;height: 12px;" on:mousedown={() => mousedown(i)}></div>
            {/if}
        {/if}
    {/each}
{/if}

<style>
    .effect,
    .layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
    }

    .mover {
        position: absolute;
        transform: translate(-50%, -50%);

        left: 50%;
        top: 50%;

        min-width: 10px;
        min-height: 10px;
        width: 30px;
        height: 30px;

        cursor: move;
        /* background-color: rgba(37, 186, 197, 0.3); */
        background-color: var(--secondary);
        border: 2px solid white;
    }
</style>
