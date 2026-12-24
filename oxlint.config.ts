import { strict as effectStrict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "oxlint";

/** Folders holding React components, hooks, and DOM rendering. */
const reactCode = ["apps/editor/**"];

export default defineConfig({
  extends: [effectStrict],
  plugins: ["typescript", "unicorn", "oxc", "import", "promise"],
  categories: { correctness: "error", suspicious: "error", perf: "error" },
  options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: "error" },
  ignorePatterns: [
    ".agent/**",
    ".agents/**",
    ".claude/**",
    ".codex/**",
    ".continue/**",
    ".cursor/**",
    ".gemini/**",
    ".opencode/**",
    ".pi/**",
    ".roo/**",
    ".windsurf/**",
    ".repos/**",
    "tools/oxlint/**",
    "**/dist/**",
  ],
  jsPlugins: [
    { name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
    { name: "anti-slop-effect", specifier: "./tools/oxlint/anti-slop/effect/index.ts" },
    { name: "timmo-effect", specifier: "./tools/oxlint/timmo-effect/index.ts" },
  ],
  rules: {
    "typescript/no-explicit-any": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/consistent-type-imports": "error",
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/only-throw-error": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-unnecessary-type-arguments": "error",
    "typescript/no-unnecessary-condition": "error",
    "typescript/strict-boolean-expressions": "error",
    "typescript/switch-exhaustiveness-check": "error",
    "typescript/prefer-nullish-coalescing": "error",
    "typescript/restrict-template-expressions": "error",
    "import/no-cycle": "error",
    "eslint/no-underscore-dangle": "error",
    "import/no-unassigned-import": ["error", { allow: ["**/*.css"] }],

    "oxc/no-accumulating-spread": "error",
    "anti-slop/no-array-filter-map": "error",
    "anti-slop/no-reduce-accumulator-copy": "error",
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-conditional-empty-object-spread": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-runtime-typeof": "error",
    "anti-slop/no-shape-in-symbol-names": "error",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unknown-returns": "error",
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/require-readable-spacing": "error",
    "anti-slop/require-safety-comment-for-type-assertion": "error",

    "anti-slop-effect/no-manual-effect-error-tag": "error",
    "anti-slop-effect/no-manual-tag-comparison": "error",
    "anti-slop-effect/no-manual-tagged-construction": "error",
    "anti-slop-effect/prefer-effect-match": "error",

    "timmo-effect/no-try-catch-in-effect-generators": "error",
    "timmo-effect/prefer-platform-services": "error",
  },
  overrides: [
    {
      files: ["**/*.test.ts", "**/*.test.tsx", "**/test/**"],
      rules: { "anti-slop-effect/no-manual-tagged-construction": "off" },
    },
    {
      files: reactCode,
      plugins: ["react", "jsx-a11y"],
      rules: {
        // Categories leave it out as pedantic; it catches hooks called outside components and hooks.
        "react/rules-of-hooks": "error",
        // Every JSX build uses the automatic runtime (tsconfig `jsx: react-jsx`).
        "react/react-in-jsx-scope": "off",
        // Fixed positional lists (e.g. grid ticks, palette swatches, skeleton slots) key by position.
        "react/no-array-index-key": "off",
        // Effects that create a canvas engine or controller store it in state as they start.
        "react/set-state-in-effect": "off",
        // react/exhaustive-deps checks the same dependency lists.
        "react/exhaustive-effect-dependencies": "off",
        "react/immutability": "off",
        "react/refs": "off",
        "react/no-unstable-nested-components": ["error", { propNamePattern: "render*" }],
      },
    },
  ],
});
