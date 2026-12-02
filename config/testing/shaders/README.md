# Paper shader backgrounds

Open **Overlays → Effects**, duplicate Lagoon, Sunset Grain, or Soft Light, and edit it.
Alternatively, create an effect, press **Add items (+)**, and choose **Motion backgrounds**.
The gallery contains fourteen distinct editable presets, one per shader type. Hover a card to animate its preview. Each preset has its own pattern, palette, and motion; all settings remain available in the editor.
Adding a shader enables **Place under slide**. Its context menu can change that
setting, output bindings, and display duration just like other effects.

Expand the shader layer in the editor sidebar to change its colours, speed,
animation toggle, and shader-specific settings. **Position and sizing** exposes
fit, scale, rotation, origins, offsets, world size, and the starting frame.
Shader layers can be mixed with existing effects, hidden, and reordered.
Three starter effects are installed through the normal default-effects mechanism.

Expand **Code** inside a motion background’s editor to edit its snippet. This uses the same section and text box as the CSS editor, and applies changes when the text box loses focus.
The gallery only shows presets. The code editor accepts one supported React component with literal props,
optionally preceded by its Paper import statement. Layout props (`width`, `height`,
`style`, and `className`) are ignored because FreeShow controls the canvas size.
Expressions, functions, arbitrary JavaScript/GLSL, and unsupported properties are
rejected. **Code** in the sidebar exports a snippet and can replace
the current shader from another snippet. It also accepts a JSON preset:

```json
{
    "shader": "mesh_gradient",
    "params": {
        "colors": ["#101026", "#5132a8", "#df73ab"],
        "speed": 0.3,
        "distortion": 0.8
    },
    "paused": false
}
```

Presets are ordinary Effect data, so existing save, duplicate, slide attachment,
output transitions, and effect clipboard behaviour apply. The library and noise
textures are bundled locally. WebGL 2 is required; rendering failures are shown
in the editor and previews, without projecting diagnostic text to the audience.
Static thumbnails release their WebGL contexts after capturing a still. Live
shader canvases are capped at 1920×1080 physical pixels; previews at 320×180.

The dependency is pinned because Paper uses breaking `0.0.x` releases. Its
Apache licence and notice are included under `public/licenses/`.

## Verification

```sh
npm run test:unit -- src/frontend/components/output/effects/shaderSnippet.test.ts
npm run test:shaders
npm run build:frontend:prod
```

The shader integration check uses headless Chromium with SwiftShader. It bundles
the actual Svelte components into an in-memory page, with no server. It samples
each shader's framebuffer and checks animation, live updates, pause, layer order,
preview cleanup, the editor controls, and the snippet import UI. Install the
Playwright Chromium browser if it is not already available.
