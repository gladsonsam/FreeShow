<script lang="ts">
    import { onMount } from "svelte"
    import type { EffectItem } from "../../../../types/Effects"
    import { EffectRender } from "./effectRenderer"

    export let items: EffectItem[]
    export let preview = false
    export let highlightedIndex: number | null = null

    let canvas: HTMLCanvasElement
    let renderer: EffectRender | undefined
    onMount(() => {
        renderer = new EffectRender(canvas, items, preview)
        return () => renderer?.stop()
    })
    $: if (renderer) renderer.updateItems(items)
    $: if (renderer) renderer.highlightedIndex = highlightedIndex
</script>

<canvas bind:this={canvas} data-animated={preview ? undefined : ""}></canvas>

<style>
    canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        background: transparent;
        border: none;
    }
</style>
