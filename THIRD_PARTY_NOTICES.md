# Third-Party Notices

This repository vendors third-party Oxlint plugins under `tools/oxlint/`. Each vendored directory retains its upstream license and provenance record (`UPSTREAM.md`).

## anti-slop

- **Source:** https://github.com/dmmulroy/anti-slop
- **Commit:** `c44ef22ca116d0ba62a3ff663a0bd13a3f3fa40b`
- **License:** MIT (`tools/oxlint/anti-slop/LICENSE`)
- **Copyright:** Copyright (c) 2026 Dillon Mulroy
- **Provenance & deviations:** `tools/oxlint/anti-slop/UPSTREAM.md`

## ESLint Stylistic (`padding-line-between-statements`)

- **Source:** https://github.com/eslint-stylistic/eslint-stylistic
- **Commit:** `435c3ea0fd26a5fef9042c4b36b6e165fbbf8d08`
- **License:** MIT (`tools/oxlint/anti-slop/vendor/eslint-stylistic/LICENSE`)
- **Copyright:** Copyright OpenJS Foundation and other contributors; Copyright (c) 2023-PRESENT ESLint Stylistic contributors
- **Provenance & adaptations:** `tools/oxlint/anti-slop/vendor/eslint-stylistic/UPSTREAM.md`

## timmo001/oxlint-rules

- **Source:** https://github.com/timmo001/oxlint-rules
- **Commit:** `8b05faeb848a581245cbd5fb1a3f109fcaede49f`
- **License:** Apache-2.0 (`tools/oxlint/timmo-effect/LICENSE`)
- **Provenance & deviations:** `tools/oxlint/timmo-effect/UPSTREAM.md`

## Local development guides

The React best practices, performance optimization and debugging guides under `.agents/skills` retain their respective licenses in each directory. The project also adapts coding conventions and lint configuration from the operator's media service.

## Inter Variable

The editor uses [Inter](https://github.com/rsms/inter) from `@fontsource-variable/inter`. HTML downloads that embed Inter include the package’s copyright notice and SIL Open Font License 1.1 in the stylesheet.

## Paper Mono

- **Package:** `@fontsource/paper-mono@6.0.0`
- **Source:** https://github.com/paper-design/paper-mono (packaged via https://fontsource.org/fonts/paper-mono)
- **License:** SIL Open Font License 1.1 (`OFL-1.1`, `node_modules/@fontsource/paper-mono/LICENSE`)
- **Copyright:**
  - Copyright 2025 The Paper-Mono.Git Project Authors
  - Paper Mono, Copyright (c) 2025 Lost Coast Labs, Inc. (Paper Design)
  - Based on Geist Mono, Copyright (c) 2023 Vercel, in collaboration with basement.studio
- **Usage:** Bundled static monospace family (weights 100–800) available offline in the editor, hosted server, desktop app, starter theme, and standalone HTML, SVG, PDF, and code exports. Standalone exports that embed Paper Mono include the package’s copyright notice and SIL Open Font License 1.1 in the stylesheet.

## Unicode mirror pairs

- **Source:** https://www.unicode.org/Public/17.0.0/ucd/BidiMirroring.txt
- **License:** Unicode License v3 (`Unicode-3.0`, https://www.unicode.org/license.txt)
- **Copyright:** Copyright © 1991-2025 Unicode, Inc.
- **Usage:** The 214 mirror pairs in `apps/editor/src/font-characters.ts`, stored as compact runs, keep both signs of a pair in a cut-down font.

## @paper-design/shaders

- **Package:** `@paper-design/shaders@0.0.84`
- **Source:** https://github.com/paper-design/shaders
- **License:** Apache-2.0 (`node_modules/@paper-design/shaders/LICENSE`)
- **Copyright / NOTICE:**
  - Paper Shaders
  - Copyright 2026 Paper
  - Powered by Paper Shaders: https://shaders.paper.design
- **Usage:** Pinned dependency providing the 30 WebGL2 fragment shaders, color parsing, noise texture, sizing options, and logo preprocessing helpers; the shared WebGL2 renderer in `apps/editor/src/shader-gl.ts` implements the matching `#version 300 es` sizing vertex shader contract.

## @paper-design/shaders-react (vendored preset data)

- **Package:** `@paper-design/shaders-react@0.0.84`
- **Source:** https://github.com/paper-design/shaders
- **License:** Apache-2.0 (`packages/core/src/vendor/paper-shaders-presets/LICENSE`, `packages/core/src/vendor/paper-shaders-presets/NOTICE`)
- **Copyright / NOTICE:**
  - Paper Shaders
  - Copyright 2026 Paper
  - Powered by Paper Shaders: https://shaders.paper.design
- **Provenance & deviations:** `packages/core/src/vendor/paper-shaders-presets/UPSTREAM.md`
- **Usage:** Static preset data for all 30 shaders vendored in `packages/core/src/vendor/paper-shaders-presets/presets.ts` without adding `@paper-design/shaders-react` as a runtime dependency.

## Google Brotli (RFC 7932 static dictionary)

- **Source:** https://github.com/google/brotli (IETF RFC 7932 Appendix A)
- **License:** MIT
- **Copyright:** Copyright (c) 2009, 2010, 2013-2016 by the Brotli Authors
- **Scope:** `apps/editor/src/brotli-dict.ts` embeds the 122,784-byte RFC 7932 Appendix A static dictionary (deflate-raw compressed) and Section 8 static transform table for client-side WOFF2 decompression when `DecompressionStream("brotli")` is unavailable. `apps/editor/src/brotli-decode.ts` was written from scratch directly from RFC 7932 and was not adapted from existing code.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Tailwind CSS v4 (Starter Theme Token Values)

- **Source:** https://github.com/tailwindlabs/tailwindcss (`packages/tailwindcss/theme.css`)
- **License:** MIT
- **Copyright:** Copyright (c) Tailwind Labs, Inc.
- **Scope:** `apps/editor/src/tailwind-theme.ts` holds the Tailwind CSS v4 default theme values (all color ramps, corner radii, container widths, font weights, font sizes, line heights, letter spacing, font stacks and shadows). Draftroom reads and writes Tailwind classes with them, and `apps/editor/src/starter-theme.ts` makes its 84 tokens from them and from the responsive breakpoints.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
