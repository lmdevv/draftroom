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

## Google Brotli (RFC 7932 static dictionary)

- **Source:** https://github.com/google/brotli (IETF RFC 7932 Appendix A)
- **License:** MIT
- **Copyright:** Copyright (c) 2009, 2010, 2013-2016 by the Brotli Authors
- **Scope:** `apps/editor/src/brotli-dict.ts` embeds the 122,784-byte RFC 7932 Appendix A static dictionary (deflate-raw compressed) and Section 8 static transform table for client-side WOFF2 decompression when `DecompressionStream("brotli")` is unavailable. `apps/editor/src/brotli-decode.ts` was written from scratch directly from RFC 7932 and was not adapted from existing code.
