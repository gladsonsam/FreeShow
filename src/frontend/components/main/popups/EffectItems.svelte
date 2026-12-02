<script lang="ts">
    import { onMount } from "svelte"
    import { activeEdit, activePopup, effects } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import Card from "../../drawer/Card.svelte"
    import Effect from "../../output/effects/Effect.svelte"
    import { effectItems } from "../../output/effects/effectItems"
    import { createBackgroundPreset, backgroundPresets } from "../../output/effects/paperShaders"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import T from "../../helpers/T.svelte"
    import Tabs from "../Tabs.svelte"

    let active = "effects"
    const tabs = {
        effects: { name: "tabs.effects", icon: "effects" },
        shaders: { name: "shader.gallery", icon: "effects" }
    }
    let hover: string | null = null

    const effectId = $activeEdit?.id || ""

    function selectEffect(data: any) {
        effects.update((a) => {
            if (!a[effectId]) return a
            a[effectId].items.push(JSON.parse(JSON.stringify(data)))
            if (data.type === "paper_shader") a[effectId].placeUnderSlide = true
            return a
        })

        activePopup.set(null)
    }

    let slowLoader = 0
    onMount(() => {
        const loader = setInterval(() => {
            slowLoader++
            if (slowLoader > Object.keys(effectItems).length + 1) clearInterval(loader)
        })
    })
</script>

<div style="position: relative;height: 100%;width: calc(100vw - (var(--navigation-width) + 20px) * 2);overflow-y: auto;">
    <Tabs {tabs} bind:active />
    {#if active === "shaders"}
        <p class="help"><T id="shader.gallery_help" /></p>
        <div class="grid">
            {#each backgroundPresets as shader}
                {@const data = createBackgroundPreset(shader.id)}
                <Card label={translateText(shader.name)} width={100 / 4} on:click={() => selectEffect(data)} checkered on:mouseenter={() => (hover = shader.id)} on:mouseleave={() => (hover = null)}>
                    {#key hover === shader.id}
                        <Effect effect={{ name: "", style: "", background: "", color: null, items: [data] }} preview={hover !== shader.id} />
                    {/key}
                </Card>
            {/each}
        </div>
    {:else}
        <MaterialButton class="shader-shortcut" on:click={() => (active = "shaders")}><T id="shader.browse" /></MaterialButton>
        <div class="grid">
            {#each Object.keys(effectItems) as type, i}
                {@const data = { type, ...effectItems[type].default }}

                <Card label={translateText(`effect.${effectItems[type].default?.type || type}`)} width={100 / 4} on:click={() => selectEffect(data)} checkered>
                    {#if slowLoader > i}
                        <Effect effect={{ name: "", style: "", background: "", color: null, items: [data] }} preview />
                    {/if}
                </Card>
            {/each}
        </div>
    {/if}
</div>

<style>
    .help {
        padding: 12px;
        opacity: 0.8;
    }
    .grid {
        display: flex;
        flex-wrap: wrap;
        flex: 1;
        padding: 5px;
        place-content: flex-start;
    }
</style>
