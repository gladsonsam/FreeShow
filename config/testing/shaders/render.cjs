// Standalone WebGL integration check. No server or running FreeShow instance needed.
const assert = require("node:assert/strict")
const fs = require("node:fs/promises")
const path = require("node:path")
const { build } = require("esbuild")
const { compile, preprocess } = require("svelte/compiler")
const sveltePreprocess = require("svelte-preprocess")
const { chromium } = require("playwright")

async function run() {
    const root = path.resolve(__dirname, "../../..")
    const bundle = await build({
        stdin: {
            contents: `
                import Effect from './src/frontend/components/output/effects/Effect.svelte';
                import Tools from './src/frontend/components/edit/PaperShaderTools.svelte';
                import {createPaperShader, paperShaders, createBackgroundPreset, backgroundPresets} from './src/frontend/components/output/effects/paperShaders';
                import {dictionary} from './src/frontend/stores';
                dictionary.set(${await fs.readFile(path.join(root, "public/lang/en.json"), "utf8")});
                let component;
                let item;
                const effect = items => ({name:'test', style:'', background:'', color:null, items});
                window.shaderTest = {
                    ids: [...paperShaders.map(s => s.id), ...backgroundPresets.map(s=>'preset:'+s.id)],
                    tools() {
                        component?.$destroy();
                        item = createPaperShader();
                        const panel = new Tools({target:document.querySelector('#target'),props:{item}});
                        panel.$on('change', e => {item=e.detail; window.editedShader=item; panel.$set({item});});
                        component = panel;
                        window.editedShader=item;
                    },
                    show(id, preview=false, edit=false) {
                        component?.$destroy();
                        item = id.startsWith('preset:') ? createBackgroundPreset(id.slice(7)) : createPaperShader(id);
                        component = new Effect({target:document.querySelector('#target'),props:{effect:effect([item]),preview,edit}});
                    },
                    update(params) { item = {...item, params:{...item.params,...params}}; component.$set({effect:effect([item])}); },
                    pause() { item = {...item, paused:true}; component.$set({effect:effect([item])}); },
                    stack() { component.$set({effect:effect([{type:'circle',x:0.5,y:0.5,radius:50,color:'#fff',thickness:10,speed:0}, item, {type:'stars',count:5,size:1,speed:0}])}); },
                    hide() { component.$set({effect:effect([{...item,hidden:true}])}); },
                    destroy() { component?.$destroy(); component = null; }
                };
            `,
            resolveDir: root,
            sourcefile: "shader-render-test.ts",
            loader: "ts"
        },
        bundle: true,
        write: false,
        format: "iife",
        platform: "browser",
        external: ["fs"],
        mainFields: ["svelte", "browser", "module", "main"],
        conditions: ["svelte", "browser"],
        plugins: [
            {
                name: "svelte",
                setup(builder) {
                    builder.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
                        const source = await fs.readFile(filename, "utf8")
                        const processed = await preprocess(source, sveltePreprocess({ typescript: { tsconfigFile: false } }), { filename })
                        return { contents: compile(processed.code, { filename, css: true }).js.code, loader: "js", resolveDir: path.dirname(filename) }
                    })
                }
            }
        ]
    })
    const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
        const errors = []
        page.on("pageerror", (error) => errors.push(error.message))
        page.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text())
        })
        await page.setContent('<div id="target" style="position:relative;width:640px;height:360px"></div>')
        // Input components import FreeShow's IPC helpers; supply the inert preload
        // bridge that an Electron renderer normally receives.
        await page.evaluate(() => {
            window.api = { receive() {}, send() {}, sendSync() {}, removeListener() {} }
        })
        await page.addScriptTag({ content: bundle.outputFiles[0].text })
        assert.deepEqual(errors, [], "component bundle initialization")
        const ids = await page.evaluate(() => window.shaderTest.ids)
        for (const id of ids) {
            await page.evaluate((id) => window.shaderTest.show(id), id)
            await page.waitForFunction(() => {
                const canvas = document.querySelector(".paper-shader canvas")
                return canvas && canvas.width === 640 && canvas.height === 360 && !document.querySelector(".error")
            })
            // Sample pixels from the real GL framebuffer to catch shader compilation,
            // uniform mapping and missing noise textures, rather than just DOM presence.
            const sample = await page.evaluate(() => {
                const canvas = document.querySelector(".paper-shader canvas")
                const gl = canvas.getContext("webgl2")
                const pixels = new Uint8Array(canvas.width * canvas.height * 4)
                gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
                let colored = 0
                for (let i = 0; i < pixels.length; i += 4) if (pixels[i] || pixels[i + 1] || pixels[i + 2]) colored++
                return { colored, error: gl.getError() }
            })
            assert.equal(sample.error, 0, `${id}: GL error`)
            assert.ok(sample.colored > 100, `${id}: empty or black framebuffer`)
            await page.evaluate(() => window.shaderTest.destroy())
            assert.equal(await page.locator("canvas").count(), 0, `${id}: leaked canvas`)
            console.log(`PASS ${id}: rendered ${sample.colored} coloured pixels and disposed`)
        }
        await page.evaluate(() => window.shaderTest.show("mesh_gradient"))
        await page.waitForFunction(() => document.querySelector(".paper-shader")?.paperShaderMount?.canvasElement.width > 0)
        const before = await page.evaluate(() => {
            const parent = document.querySelector(".paper-shader")
            window.originalMount = parent.paperShaderMount
            return parent.paperShaderMount.getCurrentFrame()
        })
        await page.waitForFunction((frame) => document.querySelector(".paper-shader").paperShaderMount.getCurrentFrame() > frame, before)
        await page.evaluate(() => window.shaderTest.update({ colors: ["#ff0000"], speed: 0.8 }))
        await page.waitForFunction(() => document.querySelector(".paper-shader").paperShaderMount === window.originalMount)
        await page.waitForFunction(() => {
            const canvas = document.querySelector(".paper-shader canvas")
            const gl = canvas.getContext("webgl2")
            const pixel = new Uint8Array(4)
            gl.readPixels(20, 20, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
            return pixel[0] > 240 && pixel[1] < 5 && pixel[2] < 5
        })
        await page.evaluate(() => window.shaderTest.pause())
        await page.waitForFunction(() => !document.querySelector("[data-animated]"))
        const paused = await page.evaluate(() => document.querySelector(".paper-shader").paperShaderMount.getCurrentFrame())
        // Advance browser frames, then confirm animation time remains fixed.
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.evaluate(() => document.querySelector(".paper-shader").paperShaderMount.getCurrentFrame()), paused)
        await page.evaluate(() => window.shaderTest.stack())
        await page.waitForFunction(() => document.querySelectorAll("#target canvas").length === 3)
        assert.deepEqual(await page.locator(".layer").evaluateAll((layers) => layers.map((layer) => (layer.querySelector(".paper-shader") ? "shader" : "canvas"))), ["canvas", "shader", "canvas"])
        await page.evaluate(() => window.shaderTest.hide())
        await page.waitForFunction(() => document.querySelectorAll("#target canvas").length === 0)
        console.log("PASS live animation, parameter update without remount, pause, mixed layer order and hiding")

        await page.evaluate(() => window.shaderTest.show("grain_gradient", true))
        await page.waitForSelector(".paper-shader img")
        assert.equal(await page.locator("canvas").count(), 0)
        assert.equal(await page.locator("[data-animated]").count(), 0)
        await page.evaluate(() => window.shaderTest.destroy())
        console.log("PASS static preview captures a still and releases its WebGL context")

        await page.evaluate(() => window.shaderTest.tools())
        await page.getByRole("checkbox", { name: "Animate", exact: true }).click()
        assert.equal(await page.evaluate(() => window.editedShader.paused), true)
        const speed = page
            .locator(".numberfield")
            .filter({ has: page.locator("label", { hasText: /^Speed$/ }) })
            .locator('input[type="text"]')
        await speed.fill("0.75")
        await speed.press("Tab")
        assert.equal(await page.evaluate(() => window.editedShader.params.speed), 0.75)
        await page.getByText("Add colour", { exact: true }).click()
        assert.equal(await page.evaluate(() => window.editedShader.params.colors.length), 5)
        assert.equal(await page.locator("textarea").count(), 0)
        await page.getByText("Code", { exact: true }).click()
        assert.ok((await page.locator("textarea").first().inputValue()).includes("<MeshGradient"))
        await page.getByText("Reset shader", { exact: true }).click()
        assert.equal(await page.evaluate(() => window.editedShader.params.colors.length), 4)
        await page.getByRole("checkbox", { name: "Animate", exact: true }).click()
        assert.equal(await page.evaluate(() => window.editedShader.paused), true)
        console.log("PASS native shader sidebar toggles, colour editing, reset and generated snippet")
        await page.locator("textarea").fill('<GrainGradient colors={["#000000", "#ffffff"]} speed={0.2} shape="wave" />')
        await page.locator("textarea").press("Tab")
        await page.waitForFunction(() => window.editedShader.shader === "grain_gradient")
        await page.locator("textarea").fill('<MeshGradient speed={alert("unsafe")} />')
        await page.locator("textarea").press("Tab")
        await page.getByRole("alert").waitFor({ state: "visible" })
        assert.equal(await page.evaluate(() => window.editedShader.shader), "grain_gradient")
        console.log("PASS shared CSS-style code editor applies valid snippets on blur and rejects expressions")

        // Rapid navigation/unmount while imports and textures are resolving.
        await page.evaluate(() => {
            for (const id of window.shaderTest.ids) window.shaderTest.show(id)
            window.shaderTest.destroy()
        })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.locator("canvas").count(), 0)
        assert.deepEqual(errors, [])
        console.log("PASS rapid navigation leaves no canvases or runtime errors")
        await page.evaluate(() => {
            window.originalGetContext = HTMLCanvasElement.prototype.getContext
            HTMLCanvasElement.prototype.getContext = function (type, ...args) {
                if (type === "webgl2") return null
                return window.originalGetContext.call(this, type, ...args)
            }
            window.shaderTest.show("mesh_gradient", false, true)
        })
        await page.waitForSelector(".paper-shader .error")
        assert.equal(await page.locator("canvas").count(), 0)
        assert.equal(await page.locator("[data-animated]").count(), 0)
        await page.evaluate(() => window.shaderTest.show("mesh_gradient"))
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.locator(".error").count(), 0)
        await page.evaluate(() => {
            window.shaderTest.destroy()
            HTMLCanvasElement.prototype.getContext = window.originalGetContext
        })
        console.log("PASS unavailable WebGL shows an editor error, releases canvases, and keeps diagnostics off output")
    } finally {
        await browser.close()
    }
}
run().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
