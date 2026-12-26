import { defineConfig } from "vite"
import { svelte, vitePreprocess } from "@sveltejs/vite-plugin-svelte"

const production = process.env.NODE_ENV === "production"

// Vite 4 hands the packed code of an inline worker to the browser as bytes in a string, which garbles
// every character outside ASCII and can stop the worker from starting. Vite 5 decodes it like this.
const readableInlineWorkers = {
    name: "readable-inline-workers",
    transform(code, id) {
        if (!id.includes("?worker&inline") || !code.includes("[atob(encodedJs)]")) return
        return { code: code.replace("[atob(encodedJs)]", "[Uint8Array.from(atob(encodedJs), (c) => c.charCodeAt(0))]"), map: null }
    }
}

export default defineConfig({
    plugins: [
        readableInlineWorkers,
        svelte({
            preprocess: vitePreprocess(),
            compilerOptions: {
                dev: !production
            },
            onwarn: (warning, handler) => {
                // disable A11y warnings
                if (warning.code.startsWith("a11y-")) return
                handler(warning)
            }
        })
    ],
    root: production ? "." : "public",
    publicDir: false,
    build: production
        ? {
              lib: {
                  entry: "src/frontend/main.ts",
                  name: "freeshow",
                  formats: ["iife"],
                  fileName: () => "bundle.js"
              },
              outDir: "public/build",
              emptyOutDir: false,
              rollupOptions: {
                  output: {
                      assetFileNames: (assetInfo) => {
                          if (assetInfo.name.endsWith(".css")) {
                              return "bundle.css"
                          }
                          return assetInfo.name
                      }
                  }
              }
          }
        : {
              outDir: "../dist",
              rollupOptions: {
                  input: "index.html"
              }
          },
    server: {
        port: 3000,
        host: "127.0.0.1",
        strictPort: true,
        middlewareMode: false
    },
    resolve: {
        dedupe: ["svelte"],
        ...(!production && { alias: { "/src": "../src" } })
    }
})
