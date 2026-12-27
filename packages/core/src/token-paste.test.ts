import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  classifyCssTokenPaste,
  ClientId,
  ColorTokenId,
  designToReplica,
  diffReplica,
  duplicateTokens,
  formatTokensCss,
  fromSheet,
  isDesign,
  LayerId,
  LocalFamily,
  maxCssTokenPasteChars,
  newLayer,
  normalizeReplica,
  NumberVariableId,
  OperationSeq,
  parseCssTokens,
  pasteCssTokens,
  pasteOverCssTokens,
  ThemeModeId,
  ThemeTokenId,
  TypographyTokenId,
  type DesignFile,
  type Replica,
  type ThemeToken,
  type TokenRef,
  type TypographyToken,
} from "./index.ts";

const night = ThemeModeId.make("night");

const blank = fromSheet({ version: 1, name: "Target", layers: [] });

/** Hand out IDs as the editor does: the name for reading, and a part that nobody else has. */
function idsOf(person: string) {
  let count = 0;

  return (name: string) => {
    count += 1;

    return (
      (name.toLowerCase().match(/[a-z0-9]+/g) ?? ["token"]).join("-") + "-" + person + String(count)
    );
  };
}

const ids = idsOf("x");

const headingStyle: TypographyToken["value"] = {
  fontSize: 20,
  typography: {
    family: "Source Serif 4 Variable",
    weight: 700,
    italic: true,
    lineHeight: "auto",
    letterSpacing: "-2%",
    align: "center",
    transform: "uppercase",
    decoration: "underline",
    overflow: "clamp",
    lines: 3,
    features: {},
  },
};

const bodyStyle: TypographyToken["value"] = {
  fontSize: 16,
  typography: {
    family: "Inter Variable",
    weight: 400,
    lineHeight: "1.5",
    letterSpacing: "0%",
    align: "left",
    transform: "none",
    decoration: "none",
    overflow: "visible",
    lines: 2,
  },
};

const heading = TypographyTokenId.make("heading");

const body = TypographyTokenId.make("body");

const styles: DesignFile = {
  ...blank,
  typographyTokens: [
    { id: heading, name: "Heading One", value: headingStyle },
    { id: body, name: "Body", value: bodyStyle },
  ],
};

const styleRef = (id: TypographyTokenId): TokenRef => ({ family: "typography", id });

const colorRef = (id: string): TokenRef => ({ family: "color", id: ColorTokenId.make(id) });

const color = (id: string, name: string, value: string) => ({
  id: ColorTokenId.make(id),
  name,
  value,
});

const themeRef = (token: ThemeToken): TokenRef => ({
  family: "theme",
  kind: token.kind,
  id: token.id,
});

/** Apply one person's change to a shared room. */
function share(room: Replica, person: string, change: (file: DesignFile) => DesignFile) {
  const page = blank.activePageId;

  return diffReplica(room, change(normalizeReplica(room, page)), {
    clientId: ClientId.make(person),
    seq: OperationSeq.make(1),
  });
}

/** Two people act at once, then the first one presses Undo. */
function together(
  start: DesignFile,
  first: (file: DesignFile) => DesignFile,
  second: (file: DesignFile) => DesignFile,
) {
  const room = designToReplica(start);
  const a = share(room, "a", first);
  const b = share(room, "b", second);
  const show = (replica: Replica) => normalizeReplica(replica, start.activePageId);
  const both = applyPatch(applyPatch(room, a), b);

  assert.deepEqual(show(applyPatch(applyPatch(room, b), a)), show(both));

  const undo = buildUndoPatch(both, captureUndoEntry(room, a), {
    clientId: ClientId.make("a"),
    seq: OperationSeq.make(2),
  });

  return { both: show(both), undone: show(applyPatch(both, undo.patch)) };
}

const pasted = (file: DesignFile, css: string, person: string) =>
  Effect.runSync(pasteCssTokens(file, css, idsOf(person))).design;

/** Count the different names in every family. */
const counts = (file: DesignFile) => [
  new Set(file.colorTokens?.map(({ name }) => name)).size,
  new Set(file.themeTokens?.map(({ name }) => name)).size,
  new Set(file.numberVariables?.map(({ name }) => name)).size,
  new Set(file.typographyTokens?.map(({ name }) => name)).size,
];

describe("tokens added by two people at once", () => {
  it("keeps both tokens with the same name, and undo removes only one's own", () => {
    const { both, undone } = together(
      blank,
      (file) => pasted(file, "--color-brand: #ff0000; --radius-card: 4px; --number-gap: 1px", "a"),
      (file) => pasted(file, "--color-brand: #0000ff; --radius-card: 9px; --number-gap: 2px", "b"),
    );

    assert.isTrue(isDesign(both));
    assert.sameMembers(both.colorTokens?.map(({ value }) => value) ?? [], ["#ff0000", "#0000ff"]);
    assert.sameMembers(both.colorTokens?.map(({ name }) => name) ?? [], ["brand", "brand 2"]);
    assert.sameMembers(both.themeTokens?.map(({ value }) => value) ?? [], [4, 9]);
    assert.sameMembers(both.numberVariables?.map(({ value }) => value) ?? [], [1, 2]);
    assert.deepEqual(
      undone.colorTokens?.map(({ value }) => value),
      ["#0000ff"],
    );
    assert.deepEqual(
      undone.themeTokens?.map(({ value }) => value),
      [9],
    );
  });

  it("keeps both copies when two people duplicate one token of every family", () => {
    const start: DesignFile = {
      ...styles,
      colorTokens: [color("brand", "brand", "#ff0000")],
      themeTokens: [{ id: ThemeTokenId.make("r"), kind: "radius", name: "card", value: 4 }],
      numberVariables: [{ id: NumberVariableId.make("n"), name: "gap", value: 8 }],
    };

    const refs: readonly TokenRef[] = [
      colorRef("brand"),
      { family: "theme", kind: "radius", id: ThemeTokenId.make("r") },
      { family: "number", id: NumberVariableId.make("n") },
      styleRef(heading),
    ];

    const duplicate = (person: string) => (file: DesignFile) =>
      duplicateTokens(file, refs, idsOf(person)).design;

    const { both, undone } = together(start, duplicate("a"), duplicate("b"));

    assert.isTrue(isDesign(both));

    assert.deepEqual(counts(both), [3, 3, 3, 4]);
    assert.deepEqual(counts(undone), [2, 2, 2, 3]);
  });

  it.effect("accepts a CSS name that is no valid token ID", () =>
    Effect.gen(function* () {
      const { design } = yield* pasteCssTokens(blank, "--color-foo_bar: #fff000", ids);
      assert.isTrue(isDesign(design));
      assert.strictEqual(design.colorTokens?.[0]?.name, "foo_bar");
    }),
  );
});

describe("the complete tokens in copied CSS", () => {
  it.effect("brings a type style back whole", () =>
    Effect.gen(function* () {
      const css = formatTokensCss(styles, [styleRef(heading), styleRef(body)]);
      assert.include(css, "--text-heading-one: 20px;");
      assert.strictEqual(classifyCssTokenPaste(css), "tokens");
      const result = yield* pasteCssTokens(blank, css, ids);
      assert.isTrue(isDesign(result.design));
      assert.strictEqual(result.added, 2);
      assert.isUndefined(result.design.themeTokens);
      assert.deepEqual(
        result.design.typographyTokens?.map(({ name, value }) => ({ name, value })),
        [
          { name: "Heading One", value: headingStyle },
          { name: "Body", value: bodyStyle },
        ],
      );
    }),
  );

  it.effect("pastes one type style over another and moves its layers along", () =>
    Effect.gen(function* () {
      const text = LayerId.make("text");

      const file: DesignFile = {
        ...styles,
        pages: [
          {
            ...styles.pages[0],
            layers: [
              {
                ...newLayer(text, "Text", { x: 0, y: 0, width: 100, height: 20 }),
                ...bodyStyle,
                bold: false,
                typographyToken: body,
              },
            ],
          },
        ],
      };

      assert.isTrue(isDesign(file));
      const css = formatTokensCss(file, [styleRef(heading)]);
      const result = yield* pasteOverCssTokens(file, css, [styleRef(body)]);
      assert.isTrue(isDesign(result.design));
      assert.strictEqual(result.updated, 1);
      assert.strictEqual(result.design.typographyTokens?.[1]?.name, "Body");
      assert.deepEqual(result.design.typographyTokens?.[1]?.value, headingStyle);
      const [layer] = result.design.pages[0].layers;
      assert.deepEqual(layer?.typography, headingStyle.typography);
      assert.strictEqual(layer?.fontSize, 20);
      assert.strictEqual(layer?.bold, true);
    }),
  );

  it.effect("keeps every name, value and font exactly", () =>
    Effect.gen(function* () {
      const typed: readonly ThemeToken[] = [
        { id: ThemeTokenId.make("t0"), kind: "opacity", name: "tiny", value: 1e-7 },
        { id: ThemeTokenId.make("t1"), kind: "radius", name: "1/2", value: 7 },
        { id: ThemeTokenId.make("t2"), kind: "spacing", name: "frac", value: 1e-7 },
        { id: ThemeTokenId.make("t3"), kind: "fontFamily", name: "weight-foo", value: "serif" },
        { id: ThemeTokenId.make("t4"), kind: "letterSpacing", name: "one", value: "1" },
        { id: ThemeTokenId.make("t5"), kind: "letterSpacing", name: "fine", value: "0.00123%" },
      ];

      const names = [
        "Brand Blue",
        "Größe",
        "日本",
        "a*/b </style>",
        "50%",
        "behavior",
        "javascript",
      ];

      const file: DesignFile = {
        ...blank,
        colorTokens: names.map((name, i) => color("c" + String(i), name, "#11223" + String(i))),
        themeTokens: typed,
      };

      const css = formatTokensCss(file, [
        ...names.map((_, i) => colorRef("c" + String(i))),
        ...typed.map(themeRef),
      ]);

      // Nothing in a name can end the comment or a style element early.
      assert.strictEqual(css.split("*/").length, 2);
      assert.notInclude(css, "<");
      const result = yield* pasteCssTokens(blank, css, ids);
      assert.strictEqual(result.renamed, 0);
      assert.deepEqual(
        result.design.colorTokens?.map(({ name, value }) => [name, value]),
        names.map((name, i) => [name, "#11223" + String(i)]),
      );
      assert.deepEqual(
        result.design.themeTokens?.map(({ kind, name, value }) => [kind, name, value]),
        typed.map(({ kind, name, value }) => [kind, name, value]),
      );
    }),
  );

  it.effect("keeps an installed font installed", () =>
    Effect.gen(function* () {
      const code: ThemeToken = {
        id: ThemeTokenId.make("code"),
        kind: "fontFamily",
        name: "code",
        value: LocalFamily.make("local:Fira Code"),
      };

      const css = formatTokensCss({ ...blank, themeTokens: [code] }, [themeRef(code)]);
      assert.include(css, '--font-code: "Fira Code";');
      const { design } = yield* pasteCssTokens(blank, css, ids);
      assert.strictEqual(design.themeTokens?.[0]?.value, "local:Fira Code");
    }),
  );

  it.effect("carries aliases and the values of other modes", () =>
    Effect.gen(function* () {
      const file: DesignFile = {
        ...blank,
        themeModes: [{ id: night, name: "Night" }],
        colorTokens: [
          { ...color("c0", "base", "#111111"), overrides: [{ modeId: night, value: "#222222" }] },
          {
            ...color("c1", "link", "#111111"),
            alias: ColorTokenId.make("c0"),
            overrides: [{ modeId: night, value: "#222222" }],
          },
        ],
      };

      assert.isTrue(isDesign(file));
      const css = formatTokensCss(file, [colorRef("c0"), colorRef("c1")], night);
      assert.include(css, "--color-base: #222222;");

      const { design } = yield* pasteCssTokens(
        { ...blank, themeModes: [{ id: ThemeModeId.make("dark-1"), name: "night" }] },
        css,
        ids,
      );

      assert.isTrue(isDesign(design));
      const [base, link] = design.colorTokens ?? [];
      assert.strictEqual(link?.alias, base?.id);
      assert.strictEqual(base?.value, "#111111");
      // The mode with the same name takes the value, whatever its ID is.
      assert.deepEqual(design.themeModes, [{ id: ThemeModeId.make("dark-1"), name: "night" }]);
      assert.deepEqual(base?.overrides, [{ modeId: ThemeModeId.make("dark-1"), value: "#222222" }]);

      // A file without that mode gets it, so no value is lost.
      const fresh = (yield* pasteCssTokens(blank, css, ids)).design;
      assert.isTrue(isDesign(fresh));
      assert.deepEqual(
        fresh.themeModes?.map(({ name }) => name),
        ["Night"],
      );
      assert.strictEqual(fresh.colorTokens?.[0]?.overrides?.[0]?.value, "#222222");
    }),
  );

  it.effect("links to an alias target that stayed behind only when it is the same token", () =>
    Effect.gen(function* () {
      const file: DesignFile = {
        ...blank,
        colorTokens: [
          color("c0", "base", "#111111"),
          { ...color("c1", "link", "#111111"), alias: ColorTokenId.make("c0") },
        ],
      };

      const css = formatTokensCss(file, [colorRef("c1")]);
      const same = (yield* pasteCssTokens(file, css, ids)).design;
      assert.strictEqual(same.colorTokens?.[2]?.alias, ColorTokenId.make("c0"));

      const other: DesignFile = { ...blank, colorTokens: [color("c0", "base", "#999999")] };
      const moved = (yield* pasteCssTokens(other, css, ids)).design;
      assert.isUndefined(moved.colorTokens?.[1]?.alias);
      assert.strictEqual(moved.colorTokens?.[1]?.value, "#111111");
    }),
  );

  it.effect("lets edited CSS lines win", () =>
    Effect.gen(function* () {
      const css = formatTokensCss(
        { ...blank, colorTokens: [color("c0", "Brand Blue", "#0000ff")] },
        [colorRef("c0")],
      );

      const edited = yield* pasteCssTokens(blank, css.replace("#0000ff;", "#00ff00;"), ids);
      assert.deepEqual(
        edited.design.colorTokens?.map(({ name, value }) => [name, value]),
        [["brand-blue", "#00ff00"]],
      );

      const added = yield* pasteCssTokens(blank, "--radius-sm: 4px;\n" + css, ids);
      assert.strictEqual(added.added, 2);
      assert.strictEqual(added.design.colorTokens?.[0]?.name, "brand-blue");

      // A block around the lines and other line endings change nothing.
      const wrapped = yield* pasteCssTokens(
        blank,
        ":root {\r\n  " + css.replaceAll("\n", "\r\n  ") + "\r\n}",
        ids,
      );

      assert.strictEqual(wrapped.design.colorTokens?.[0]?.name, "Brand Blue");
    }),
  );

  it.effect("never trusts the comment", () =>
    Effect.gen(function* () {
      const css = formatTokensCss(styles, [styleRef(heading)]);
      const start = css.indexOf("/*");
      const plain = css.slice(0, start);
      const comment = css.slice(start);
      assert.isAbove(start, 0);

      const broken = {
        truncated: css.slice(0, -40),
        "no json": plain + comment.replace("{", "{,"),
        "other version": plain + comment.replace("v1", "v9"),
        "other value": plain + comment.replace('"fontSize":20', '"fontSize":21'),
        "invalid value": plain + comment.replace('"lines":3', '"lines":-3'),
        "extra field": plain + comment.replace('"lines":3', '"lines":3,"evil":true'),
        "blank name": plain + comment.replace('"name":"Heading One"', '"name":" "'),
        "long name": plain + comment.replace("Heading One", "Heading One" + " x".repeat(200)),
      };

      for (const [label, text] of Object.entries(broken)) {
        const result = yield* pasteCssTokens(blank, text, ids);
        assert.isTrue(isDesign(result.design), label);
        assert.isUndefined(result.design.typographyTokens, label);
        assert.strictEqual(result.design.themeTokens?.length, 5, label);
      }

      // Hidden content cannot bring a value that the visible lines do not show.
      const lying = yield* pasteCssTokens(blank, "--color-a: #ffffff;\n" + comment, ids);
      assert.strictEqual(lying.added, 1);
      assert.isUndefined(lying.design.typographyTokens);

      const alone = yield* Effect.flip(pasteCssTokens(blank, comment, ids));
      assert.strictEqual(alone.code, "NotTokenCss");

      const hostile = yield* Effect.flip(
        pasteCssTokens(blank, plain + "--color-a: url(x);" + comment, ids),
      );

      assert.strictEqual(hostile.code, "Hostile");
    }),
  );

  it.effect("refuses an alias cycle and too many tokens in the comment", () =>
    Effect.gen(function* () {
      const file: DesignFile = {
        ...blank,
        colorTokens: [
          color("c0", "a", "#111111"),
          { ...color("c1", "b", "#111111"), alias: ColorTokenId.make("c0") },
        ],
      };

      const css = formatTokensCss(file, [colorRef("c0"), colorRef("c1")]);
      const cycle = css.replace('"id":"c0"', '"id":"c0","alias":"c1"');
      assert.notStrictEqual(cycle, css);
      const result = yield* pasteCssTokens(blank, cycle, ids);
      assert.isTrue(isDesign(result.design));
      assert.isTrue(result.design.colorTokens?.every(({ alias }) => alias === undefined));

      const colorTokens = Array.from({ length: 2001 }, (_, i) =>
        color("m" + String(i), "m" + String(i), "#111111"),
      );

      const many = formatTokensCss(
        { ...blank, colorTokens },
        colorTokens.map(({ id }) => colorRef(id)),
      );

      assert.strictEqual((yield* Effect.flip(pasteCssTokens(blank, many, ids))).code, "TooMany");
    }),
  );

  it.effect("moves as many type styles as other tokens in one paste", () =>
    Effect.gen(function* () {
      const typographyTokens = Array.from({ length: 2000 }, (_, i) => ({
        id: TypographyTokenId.make("s" + String(i)),
        name: "Style " + String(i),
        value: headingStyle,
      }));

      const css = formatTokensCss(
        { ...blank, typographyTokens },
        typographyTokens.map(({ id }) => styleRef(id)),
      );

      const { design } = yield* pasteCssTokens(blank, css, ids);
      assert.strictEqual(design.typographyTokens?.length, 2000);
      assert.isUndefined(design.themeTokens);
    }),
  );
});

/** What another program or an editor without the comment gets. */
const visible = (css: string) =>
  css.slice(0, css.indexOf("/*") + 1 || undefined).replace(/\/$/, "");

describe("the CSS lines alone", () => {
  it.effect("gives clashing names a suffix", () =>
    Effect.gen(function* () {
      const file: DesignFile = {
        ...styles,
        colorTokens: [
          color("c0", "Brand Blue", "#0000ff"),
          color("c1", "brand-blue", "#00ffff"),
          color("c2", "日本", "#111111"),
          color("c3", "中国", "#222222"),
        ],
        themeTokens: [
          { id: ThemeTokenId.make("f"), kind: "fontFamily", name: "body", value: "serif" },
          { id: ThemeTokenId.make("w"), kind: "fontFamily", name: "weight-body", value: "serif" },
          { id: ThemeTokenId.make("fw"), kind: "fontWeight", name: "body", value: 700 },
        ],
      };

      const css = formatTokensCss(file, [
        ...["c0", "c1", "c2", "c3"].map(colorRef),
        ...(file.themeTokens ?? []).map(themeRef),
        styleRef(body),
      ]);

      const names = [...css.matchAll(/^(--[^:]+):/gm)].map((match) => match[1]);
      assert.strictEqual(new Set(names).size, names.length, names.join(" "));
      const parsed = yield* parseCssTokens(visible(css));
      assert.deepEqual(
        parsed.flatMap((token) => (token.kind === "color" ? [token.value] : [])),
        ["#0000ff", "#00ffff", "#111111", "#222222"],
      );
      // A font called "weight-body" is still a font.
      assert.strictEqual(parsed.filter(({ kind }) => kind === "fontFamily").length, 3);
    }),
  );

  it.effect("accepts names that look like active CSS, and very small and large numbers", () =>
    Effect.gen(function* () {
      const parsed = yield* parseCssTokens(
        [
          "--color-behavior: #ff0000",
          "--color-javascript: #ffff00",
          "--color-x-moz-binding: #000000",
          "--opacity-tiny: 1e-7%",
          "--spacing-tiny: 1e-7px",
          "--spacing-huge: 1e+21px",
          "--tracking-fine: 0.0000123em",
          "--tracking-finest: 1.23e-9em",
        ].join(";\n"),
      );

      assert.deepEqual(
        parsed.map(({ value }) => value),
        ["#ff0000", "#ffff00", "#000000", 1e-7, 1e-7, 1e21, "0.00123%", "0.000000123%"],
      );

      for (const active of [
        "--color-a: javascript:alert(1)",
        "--radius-a: expression(alert(1))",
        "behavior: #default; --color-a: #fff",
        "--color-a: #fff; -moz-binding: x",
      ])
        yield* Effect.flip(parseCssTokens(active));
    }),
  );

  it.effect("maps generic font names and skips a font it cannot use", () =>
    Effect.gen(function* () {
      const parsed = yield* parseCssTokens(`@theme {
        --font-sans: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji";
        --font-serif: ui-serif, Georgia, Cambria, "Times New Roman", Times, serif;
        --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
        --font-round: ui-rounded, sans-serif;
        --font-mac: -apple-system, BlinkMacSystemFont, "Segoe UI";
        --font-hand: cursive, serif;
      }`);

      assert.deepEqual(
        parsed.map(({ value }) => value),
        ["system-ui", "serif", "monospace", "system-ui", "system-ui", "serif"],
      );

      const result = yield* pasteCssTokens(
        blank,
        `--font-a: "O'Reilly Sans"; --font-b: fantasy; --color-a: #ffffff`,
        ids,
      );

      assert.strictEqual(result.added, 1);
      assert.strictEqual(result.skipped, 2);
      const none = yield* Effect.flip(pasteCssTokens(blank, "--font-b: fantasy", ids));
      assert.strictEqual(none.code, "NoTokens");
    }),
  );

  it.effect("limits the number of blocks", () =>
    Effect.gen(function* () {
      for (const block of [":root{}", "@theme{}", "@theme default{ }"]) {
        const text = block.repeat(Math.floor(maxCssTokenPasteChars / block.length));
        assert.strictEqual(classifyCssTokenPaste(text), "tokens");
        assert.strictEqual((yield* Effect.flip(parseCssTokens(text))).code, "TooMany");
      }

      const few = ":root{--color-a:#ffffff}".repeat(50);
      assert.strictEqual((yield* parseCssTokens(few)).length, 50);
    }),
  );

  it("takes bare lines for tokens only with a known prefix", () => {
    for (const text of [
      "--verbose: prints more output",
      "--note: remember milk",
      "--help: show help\n--port: port number",
      "--verbose: see --color-red: it is not a token",
      "--shadow-md: 0 4px 6px black;",
    ])
      assert.strictEqual(classifyCssTokenPaste(text), "not-tokens", text);

    for (const text of [
      "--color-a: #ffffff",
      "--shadow-md: 0 4px 6px black;\n--color-a: #ffffff;",
      "/* mine */\n--Text-Lg: 18px",
      ":root { --note: remember milk }",
      "@theme { --shadow-md: 0 4px 6px black }",
    ])
      assert.strictEqual(classifyCssTokenPaste(text), "tokens", text);
  });
});

describe("pasting over selected tokens", () => {
  const file: DesignFile = {
    ...blank,
    colorTokens: [
      color("a", "a", "#111111"),
      { ...color("b", "b", "#111111"), alias: ColorTokenId.make("a") },
      color("x", "x", "#222222"),
      color("y", "y", "#333333"),
    ],
    themeTokens: [{ id: ThemeTokenId.make("r"), kind: "radius", name: "r", value: 1 }],
  };

  it.effect("says how many tokens it skipped and why", () =>
    Effect.gen(function* () {
      const alias = yield* pasteOverCssTokens(file, "--color-z: #00ff00", [colorRef("b")]);
      assert.strictEqual(alias.design, file);
      assert.strictEqual(alias.updated, 0);
      assert.deepEqual(alias.reasons, { alias: 1, type: 0, value: 0 });

      const mixed = yield* pasteOverCssTokens(file, "--color-z: #ff0000; --color-y: #00ff00", [
        ...["a", "x", "y", "b"].map(colorRef),
        { family: "theme", kind: "radius", id: ThemeTokenId.make("r") },
      ]);

      assert.strictEqual(mixed.updated, 2);
      assert.strictEqual(mixed.skipped, 3);
      assert.deepEqual(mixed.reasons, { alias: 1, type: 1, value: 1 });
      assert.deepEqual(
        mixed.design.colorTokens?.map(({ value }) => value),
        ["#ff0000", "#ff0000", "#00ff00", "#333333"],
      );
    }),
  );

  it.effect("updates many linked tokens and their layers together", () =>
    Effect.gen(function* () {
      const count = 40;

      const colorTokens = Array.from({ length: count }, (_, i) =>
        color("c" + String(i), "c" + String(i), "#1111" + String(10 + i)),
      );

      const themeTokens = Array.from({ length: count }, (_, i): ThemeToken => ({
        id: ThemeTokenId.make("s" + String(i)),
        kind: "radius",
        name: "s" + String(i),
        value: i,
      }));

      const large: DesignFile = {
        ...blank,
        themeModes: [{ id: night, name: "Night" }],
        colorTokens,
        themeTokens,
        pages: [
          {
            ...blank.pages[0],
            layers: Array.from({ length: count }, (_, i) => ({
              ...newLayer(LayerId.make("l" + String(i)), "Rectangle", {
                x: 0,
                y: 0,
                width: 10,
                height: 10,
              }),
              fill: "#1111" + String(10 + i),
              fillToken: ColorTokenId.make("c" + String(i)),
              radius: i,
              tokenBindings: { radius: ThemeTokenId.make("s" + String(i)) },
            })),
          },
        ],
      };

      assert.isTrue(isDesign(large));
      const refs = [...colorTokens.map(({ id }) => colorRef(id)), ...themeTokens.map(themeRef)];
      const css = "--color-z: #ff0000; --radius-z: 3px";
      const result = yield* pasteOverCssTokens(large, css, refs);
      let single = large;

      for (const ref of refs) single = (yield* pasteOverCssTokens(single, css, [ref])).design;
      assert.deepEqual(result.design, single);
      assert.isTrue(isDesign(result.design));
      assert.strictEqual(result.updated, 2 * count - 1);
      assert.isTrue(
        result.design.pages[0].layers.every(
          ({ fill, radius }) => fill === "#ff0000" && radius === 3,
        ),
      );
    }),
  );
});
