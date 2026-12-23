// Prepare a fresh CI checkout without running the release cleanup scripts.
const fs = require("node:fs")
const path = require("node:path")
const root = path.join(__dirname, "..")
const phase = process.argv[2]
if (phase === "prepare") {
    for (const name of ["svelte", "electron", "server"]) {
        const source = path.join(root, "config", "typescript", `tsconfig.${name}.json`)
        const config = JSON.parse(fs.readFileSync(source, "utf8"))
        config.compilerOptions = { ...config.compilerOptions, sourceMap: false }
        fs.writeFileSync(source.replace(".json", ".prod.json"), JSON.stringify(config))
    }
    fs.copyFileSync(path.join(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"), path.join(root, "public/assets/pdf.worker.min.mjs"))
    fs.writeFileSync(path.join(root, "public/release.json"), JSON.stringify({ repo: process.env.GITHUB_REPOSITORY || "local" }))
} else if (phase === "package") {
    const html = path.join(root, "public/index.html")
    const contents = fs.readFileSync(html, "utf8")
    const marker = '<script type="module" src="/src/frontend/main.ts"></script>'
    if (!contents.includes(marker)) throw new Error("Expected the source HTML entry point")
    fs.writeFileSync(html, contents.replace(marker, '<script type="module" crossorigin src="./build/bundle.js"></script><link rel="stylesheet" href="./build/bundle.css">'))
    fs.mkdirSync(path.join(root, "build/public"), { recursive: true })
    fs.copyFileSync(path.join(root, "public/icon.png"), path.join(root, "build/public/icon.png"))
    fs.writeFileSync(path.join(root, "public/development-build.json"), JSON.stringify({ commit: process.env.GITHUB_SHA, workflowRun: process.env.GITHUB_RUN_ID }))
    fs.writeFileSync(path.join(root, "config/building/electron-builder.development.json"), JSON.stringify({ extends: "config/building/electron-builder.local.yaml", afterPack: null, publish: null }))
} else {
    throw new Error("Use prepare or package")
}
