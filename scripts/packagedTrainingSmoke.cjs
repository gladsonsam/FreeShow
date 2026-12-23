// Run only against an isolated fixture; never against a user's installed profile.
const { _electron } = require("playwright")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const assert = require("node:assert/strict")
const executablePath = process.argv[2]
const asar = process.argv[3]
if (!executablePath) throw Error("Provide packaged executable (or Electron runtime plus ASAR)")
const root = fs.mkdtempSync(path.join(os.tmpdir(), "freeshow-packaged-capture-"))
const stores = path.join(root, "stores"),
    data = path.join(root, "data")
fs.mkdirSync(stores, { recursive: true })
fs.mkdirSync(path.join(data, "Shows"), { recursive: true })
const configPath = path.join(stores, "config.json")
const write = (name, value) => fs.writeFileSync(path.join(stores, name + ".json"), JSON.stringify(value))
write("config", { loaded: true, dataPath: data, autoErrorReporting: false, bounds: { x: 0, y: 0, width: 1280, height: 900 }, trainingCapture: { enabled: true, obsEnabled: false, obsUrl: "ws://127.0.0.1:4455" } })
fs.writeFileSync(configPath, "\uFEFF" + fs.readFileSync(configPath, "utf8"))
write("settings", { initialized: true, ai: { enabled: false }, autosave: "never", alertUpdates: false, disabledServers: { remote: true, stage: true, controller: true }, outputs: {} })
const show = { name: "Capture smoke", category: "song", settings: { activeLayout: "layout" }, slides: { verse: { group: "verse", color: "#ffffff", items: [{ type: "text", lines: [{ text: [{ value: "Fixture verse words" }] }] }] } }, layouts: { layout: { name: "Default", slides: [{ id: "verse" }] } }, meta: {} }
fs.writeFileSync(path.join(data, "Shows", "Capture smoke.show"), JSON.stringify(["capture-smoke", show]))
const report = { fixture: root, success: false }
;(async () => {
    const app = await _electron.launch({ executablePath, args: [...(asar ? [asar] : []), "--no-sandbox", "--disable-gpu", "--user-data-dir=" + path.join(root, "userData")], env: { ...process.env, NODE_ENV: "production", FS_MOCK_STORE_PATH: stores }, timeout: 60000 })
    app.process().stdout.on("data", (x) => process.stdout.write(x))
    app.process().stderr.on("data", (x) => process.stderr.write(x))
    try {
        let page
        for (let n = 0; n < 120; n++) {
            page = app.windows().find((p) => p.url().endsWith("/index.html"))
            if (page) break
            await new Promise((r) => setTimeout(r, 500))
        }
        assert.ok(page, "Main window opened")
        await page.getByText("FreeShow", { exact: true }).first().waitFor({ timeout: 120000 })
        // Reproduce Windows PowerShell Set-Content -Encoding UTF8 while the app runs.
        fs.writeFileSync(configPath, "\uFEFF" + fs.readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""))
        const request = (channel, data) =>
            page.evaluate(
                ({ channel, data }) =>
                    new Promise((resolve, reject) => {
                        const id = "capture-smoke-" + crypto.randomUUID()
                        const timer = setTimeout(() => {
                            window.api.removeListener("MAIN", id)
                            reject(Error("IPC timeout: " + channel))
                        }, 10000)
                        window.api.receive(
                            "MAIN",
                            (msg, listenerId) => {
                                if (listenerId !== id || msg.channel !== channel) return
                                clearTimeout(timer)
                                window.api.removeListener("MAIN", id)
                                resolve(msg.data)
                            },
                            id
                        )
                        window.api.send("MAIN", { channel, data }, id)
                    }),
                { channel, data }
            )
        const loaded = await request("SHOW", { id: "capture-smoke", name: "Capture smoke" })
        assert.equal(loaded.content[1].name, show.name)
        const status = await request("TRAINING_STATUS")
        assert.equal(status.enabled, true)
        assert.equal(status.error, "")
        assert.ok(status.file)
        await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()
                .find((w) => w.webContents.getURL().endsWith("/index.html"))
                .webContents.send("MAIN", { channel: "API", data: { action: "index_select_slide", data: { showId: "capture-smoke", index: 0 } } })
        )
        let entries = []
        for (let n = 0; n < 100; n++) {
            entries = fs.readFileSync(status.file, "utf8").trim().split("\n").map(JSON.parse)
            if (entries.some((e) => e.type === "lyric_snapshot" && e.data.content.text === "Fixture verse words")) break
            await new Promise((r) => setTimeout(r, 100))
        }
        assert.ok(
            entries.some((e) => e.type === "lyric_snapshot" && e.data.content.text === "Fixture verse words"),
            "Actual slide changes reach journal after BOM write"
        )
        report.loadedShow = loaded.content[1].name
        report.types = [...new Set(entries.map((e) => e.type))]
        report.success = true
    } catch (error) {
        report.error = String(error)
        throw error
    } finally {
        fs.mkdirSync("dist", { recursive: true })
        fs.writeFileSync("dist/packaged-training-smoke.json", JSON.stringify(report, null, 2))
        await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
    }
})().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
