# Upstream Provenance

- **Package:** `@paper-design/shaders-react@0.0.84`
- **Source:** https://github.com/paper-design/shaders
- **License:** Apache-2.0 (`LICENSE`, `NOTICE`)
- **Copyright:** Copyright 2026 Paper — https://shaders.paper.design

## Extracted data and deviations

- `presets.ts` contains only the static preset definitions (`*Presets` arrays and their preset parameter objects) extracted from `dist/shaders/*.js` for all 30 shaders, without adding `@paper-design/shaders-react` as a runtime dependency.
- Constant default sizing metadata (`originX: 0.5`, `originY: 0.5`, `worldWidth: 0`, `worldHeight: 0`, `frame: 0`) and the redundant `margin` shorthand (already expanded into `marginLeft`, `marginRight`, `marginTop`, `marginBottom`) are omitted when normalizing into Draftroom's `ShaderPresetDef` shape.
