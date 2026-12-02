<script lang="ts" context="module">
    const cache = new Map<string, string>()
</script>

<script lang="ts">
    import { onMount } from "svelte"
    import type { ShaderMount } from "@paper-design/shaders"
    import type { PaperShaderItem } from "../../../../types/Effects"
    import T from "../../helpers/T.svelte"
    import { getPaperShader } from "./paperShaders"

    export let item: PaperShaderItem
    export let preview = false
    export let showError = false

    let host: HTMLDivElement
    let mount: ShaderMount | undefined
    let snapshot = ""
    let error = ""
    let disposed = false
    let version = 0
    let runtime: typeof import("./paperShaderRuntime")
    let snapshotFrame = 0
    let resizeObserver: ResizeObserver
    let currentShader = ""
    let appliedFrame = 0
    let lastSettings = ""

    // Preview cards release their GL context after taking a still. Only visible
    // cards create a context, and the cache is bounded across library browsing.
    function disposeMount() {
        cancelAnimationFrame(snapshotFrame)
        resizeObserver?.disconnect()
        mount?.canvasElement.removeEventListener("webglcontextlost", contextLost)
        mount?.dispose()
        mount = undefined
    }

    async function update(settings: string) {
        const request = ++version
        try {
            if (preview && cache.has(settings)) {
                disposeMount()
                snapshot = cache.get(settings)!
                return
            }
            runtime ||= await import("./paperShaderRuntime")
            if (disposed || request !== version) return
            if (!mount || currentShader !== item.shader) {
                disposeMount()
                const next = await runtime.mountPaperShader(host, item, preview, () => !disposed && request === version)
                if (!next) return
                if (disposed || request !== version) {
                    next.dispose()
                    return
                }
                mount = next
                currentShader = item.shader
                appliedFrame = Number(item.params.frame || 0)
                next.canvasElement.addEventListener("webglcontextlost", contextLost)
            } else {
                const uniforms = await runtime.getShaderUniforms(item)
                if (disposed || request !== version || !mount) return
                mount.setUniforms(uniforms)
            }
            error = ""
            const frame = Number(item.params.frame || 0)
            if (frame !== appliedFrame) {
                appliedFrame = frame
                mount.setFrame(frame)
            }
            mount.setSpeed(preview || item.paused ? 0 : Number(item.params.speed || 0))
            if (preview) {
                resizeObserver?.disconnect()
                resizeObserver = new ResizeObserver(() => {
                    cancelAnimationFrame(snapshotFrame)
                    snapshotFrame = requestAnimationFrame(() => {
                        if (!mount || disposed || request !== version || !host.clientWidth || !host.clientHeight) return
                        mount.setFrame(frame)
                        if (!mount.canvasElement.width || !mount.canvasElement.height) return
                        snapshot = mount.canvasElement.toDataURL()
                        if (cache.size >= 60) cache.delete(cache.keys().next().value)
                        cache.set(settings, snapshot)
                        disposeMount()
                    })
                })
                resizeObserver.observe(host)
            }
        } catch (e) {
            if (disposed || request !== version) return
            console.warn("Paper shader could not render", e)
            error = getPaperShader(item.shader) ? "shader.render_error" : "shader.unsupported"
            disposeMount()
            // ShaderMount attaches its canvas before checking WebGL support.
            host.querySelectorAll("canvas").forEach((canvas) => canvas.remove())
        }
    }

    function contextLost(event: Event) {
        event.preventDefault()
        error = "shader.render_error"
        disposeMount()
    }

    let visible = false
    $: settings = JSON.stringify([item.shader, item.params, item.paused, preview])
    $: if (visible && settings !== lastSettings) {
        lastSettings = settings
        snapshot = ""
        update(settings)
    }

    onMount(() => {
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return
            visible = true
            observer.disconnect()
        })
        if (preview) observer.observe(host)
        else visible = true

        return () => {
            disposed = true
            version++
            observer.disconnect()
            disposeMount()
        }
    })
</script>

<div class="paper-shader" bind:this={host} data-animated={!error && !preview && !item.paused && Number(item.params.speed || 0) !== 0 ? "" : undefined}>
    {#if snapshot}<img src={snapshot} alt="" />{/if}
    {#if error && showError}
        <div class="error" role="status"><T id={error} /></div>
    {/if}
</div>

<style>
    .paper-shader {
        position: absolute;
        inset: 0;
        overflow: hidden;
    }
    .paper-shader :global(canvas),
    img {
        width: 100%;
        height: 100%;
        display: block;
    }
    .error {
        position: absolute;
        inset: 0;
        display: grid;
        place-content: center;
        padding: 15px;
        text-align: center;
        font-size: 20px;
        background: #171324;
        color: white;
    }
</style>
