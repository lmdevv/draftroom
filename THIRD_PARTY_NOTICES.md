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

## @paper-design/shaders

- **Package:** `@paper-design/shaders@0.0.84`
- **Source:** https://github.com/paper-design/shaders
- **License:** Apache-2.0 (`node_modules/@paper-design/shaders/LICENSE`)
- **Copyright / NOTICE:**
  - Paper Shaders
  - Copyright 2026 Paper
  - Powered by Paper Shaders: https://shaders.paper.design
- **Usage:** Pinned dependency providing the 30 WebGL2 fragment shaders, color parsing, noise texture, sizing options, and logo preprocessing helpers; the shared WebGL2 renderer in `apps/editor/src/shader-gl.ts` implements the matching `#version 300 es` sizing vertex shader contract.
