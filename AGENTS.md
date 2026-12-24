# Draftroom development

Build an independent editor from observable workflows. Keep proprietary code, private design files, reference bundles, credentials and raw inspection data out of this tree. Use original fixtures and record reproducible behavior in your own words.

## Code quality

Read [.agents/skills/coding-standards/SKILL.md](.agents/skills/coding-standards/SKILL.md) and its references for the change. Apply the local React, debugging and performance skills when relevant. Follow the operator's Poteto mode instructions when available.

- Model document state with Effect Schema and branded IDs. Decode external data before use. Keep recoverable problems in the typed error channel until the UI or CLI can report them.
- Use Effect for workflows and I/O. Keep geometry, tree transformations and rendering pure. Browser-specific code belongs in the editor. Use a single history entry per committed gesture.
- Keep parent layers before children and preserve sibling order. When changing the saved format, migrate old documents and test round trips. Never silently discard unreadable user data.
- Preserve strict TypeScript, the Effect diagnostics and type-aware Oxlint rules. Avoid unchecked casts, suppressions and unreviewed exclusions. The root CLI alone opts into the pinned Effect filesystem APIs. The core package opts into the Effect Vitest adapter for its tests. Keep vendored rules and their attribution together.
- Run `pnpm fmt` and `pnpm check`. Reproduce defects in a test, fix the cause and verify the interaction. Inspect browser screenshots for visual changes.

## Continuing the work

Read [the inventory guide](docs/parity.md) and [progress](docs/progress.md). Check the working tree before editing. Preserve changes from other contributors. Implement a complete workflow, test it and update the inventory with evidence. Keep the next unfinished step and any blockers in the progress log. Compare with the reference where available. Never claim full coverage based on the scenario count alone.
