# Motion backgrounds

Use **Overlays → Effects → Add items → Motion backgrounds**, or duplicate a starter effect.
All 14 presets are editable. **Code** uses the existing CSS text-box UI and applies on blur.
It accepts a supported Paper React component with literal props or `{ "shader": "mesh_gradient", "params": { "speed": 0.3 } }`.
Executable expressions are rejected; saved presets work offline.

WebGL 2 is required. Static thumbnails release their GPU contexts after capture.
Paper's licence and notice are in `public/licenses/`.

```sh
npm run test:unit -- src/frontend/components/output/effects/shaderSnippet.test.ts
npm run test:shaders
npm run build:frontend:prod
```

The rendering check requires Playwright Chromium and runs without a server.
