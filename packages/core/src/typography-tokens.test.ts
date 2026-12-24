import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  activePage,
  changeColorToken,
  changeTypographyToken,
  ColorTokenId,
  commit,
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  readSheet,
  reconcileTokens,
  TypographyToken,
  TypographyTokenId,
  typographyOf,
  withSheet,
  writeDesign,
  writeSheet,
  type DesignFile,
  type Layer,
  type Sheet,
  type Typography,
  type TypographyTokenCommand,
} from "./index.ts";

const box = { x: 10, y: 20, width: 160, height: 48 };

const linearGradient = {
  kind: "linear",
  angle: 90,
  stops: [
    { position: 0, color: "#ff0000", opacity: 1 },
    { position: 100, color: "#0000ff", opacity: 1 },
  ],
} as const;

const headingType: Typography = {
  family: "Inter Variable",
  weight: 700,
  lineHeight: "1.2",
  letterSpacing: "-2%",
  align: "left",
  transform: "none",
  decoration: "none",
  overflow: "visible",
  lines: 2,
};

const bodyType: Typography = {
  ...headingType,
  family: "sans-serif",
  weight: 400,
  lineHeight: "1.5",
  letterSpacing: "0px",
};

const displayType: Typography = {
  family: "serif",
  weight: 400,
  italic: true,
  lineHeight: "48px",
  letterSpacing: "1px",
  align: "center",
  transform: "uppercase",
  decoration: "underline",
  overflow: "clamp",
  lines: 3,
};

const makeLayer = (id: string, kind: Layer["kind"], overrides?: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), kind, box),
  ...overrides,
});

const tokenId = (id: string) => TypographyTokenId.make(id);

const headingToken = {
  id: tokenId("heading"),
  name: "Heading",
  value: { fontSize: 32, typography: headingType },
};

const bodyToken = {
  id: tokenId("body"),
  name: "Body",
  value: { fontSize: 16, typography: bodyType },
};

const displayValue = { fontSize: 40, typography: displayType };

const headline = makeLayer("headline", "Text", {
  text: "Launch plan",
  fill: "#112233",
  fontSize: headingToken.value.fontSize,
  bold: true,
  typography: headingType,
});

const subhead = makeLayer("subhead", "Text", {
  text: "Keep these words",
  fill: linearGradient,
  fontSize: 18,
  bold: false,
});

const linkedHeadline: Layer = { ...headline, typographyToken: headingToken.id };

const baseSheet: Sheet = { version: 1, name: "Deck", layers: [headline, subhead] };

const baseFile = fromSheet(baseSheet);

const firstPage = baseFile.pages[0];

const createHeading = {
  kind: "create",
  id: headingToken.id,
  name: " Heading ",
  layerId: headline.id,
} as const;

const editHeading = {
  kind: "edit",
  id: headingToken.id,
  name: "Display",
  value: displayValue,
} as const;

const invalidValues = [
  ...[0, -12, Number.NaN, Number.POSITIVE_INFINITY].map((fontSize) => ({
    fontSize,
    typography: headingType,
  })),
  ...[
    ...["", "0", "-1.2", "1.5em", "normal"].map((lineHeight) => ({ lineHeight })),
    ...["", "0.1em", "wide"].map((letterSpacing) => ({ letterSpacing })),
    ...[0, 1001, 450.5].map((weight) => ({ weight })),
    ...[0, 1001, 1.5].map((lines) => ({ lines })),
  ].map((patch) => ({ fontSize: 20, typography: { ...headingType, ...patch } })),
];

const bind = { kind: "bind", id: headingToken.id, layerId: subhead.id } as const;

const missing = tokenId("missing");

it.effect("validates CSS-safe IDs, trimmed names, type metrics and ranges", () =>
  Effect.gen(function* () {
    const decode = Schema.decodeUnknownEffect(TypographyToken);

    for (const id of ["heading", "body-1", "0-9", "a"]) {
      const item = { ...headingToken, id };
      assert.deepEqual(yield* decode(item), item);
    }

    const bad = [
      ...["", "Heading", "body_1", "body 1", "#heading", "café"].map((id) => ({ id })),
      ...["", " ", " Heading", "Heading "].map((name) => ({ name })),
      ...invalidValues.map((value) => ({ value })),
      ...[{ family: "unavailable" }, { overflow: "scroll" }, { align: "auto" }].map((patch) => ({
        value: { fontSize: 20, typography: { ...headingType, ...patch } },
      })),
    ];

    for (const patch of bad)
      assert.isTrue(yield* Effect.isFailure(decode({ ...headingToken, ...patch })));
  }),
);

it.effect("create captures resolved metrics and binding preserves text and paint", () =>
  Effect.gen(function* () {
    const created = yield* changeTypographyToken(baseFile, createHeading);
    assert.deepEqual(created.typographyTokens, [headingToken]);
    assert.deepEqual(activePage(created).layers, [linkedHeadline, subhead]);

    const fromDefault = yield* changeTypographyToken(created, {
      ...createHeading,
      id: bodyToken.id,
      name: "Body",
      layerId: subhead.id,
    });

    assert.deepEqual(fromDefault.typographyTokens?.[1]?.value, {
      fontSize: subhead.fontSize,
      typography: typographyOf(subhead),
    });
    assert.deepEqual(yield* readDesign(yield* writeDesign(fromDefault)), fromDefault);
    const bound = yield* changeTypographyToken(created, bind);
    const resolved = { ...subhead, ...headingToken.value, bold: true };
    assert.deepEqual(activePage(bound).layers[1], {
      ...resolved,
      typographyToken: headingToken.id,
    });
    assert.strictEqual(yield* changeTypographyToken(bound, bind), bound);
    const detach = { kind: "detach", layerId: subhead.id } as const;
    const detached = yield* changeTypographyToken(bound, detach);
    assert.deepEqual(activePage(detached).layers[1], resolved);
    assert.strictEqual(yield* changeTypographyToken(detached, detach), detached);
  }),
);

const caption = { ...subhead, ...bodyToken.value, typographyToken: bodyToken.id };

const fileWith = (...other: Layer[]): DesignFile => ({
  ...baseFile,
  typographyTokens: [headingToken, bodyToken],
  pages: [
    { ...firstPage, layers: [linkedHeadline, caption] },
    { id: PageId.make("other"), name: "Other", layers: other },
  ],
});

it.effect("edit and delete span hidden and locked uses while preserving a different style", () =>
  Effect.gen(function* () {
    const locked = { ...linkedHeadline, id: LayerId.make("locked"), locked: true };
    const hidden = { ...linkedHeadline, id: LayerId.make("hidden"), hidden: true };
    const edited = yield* changeTypographyToken(fileWith(locked, hidden), editHeading);
    assert.deepEqual(edited.typographyTokens, [
      { id: headingToken.id, name: "Display", value: displayValue },
      bodyToken,
    ]);
    const styled = (layer: Layer) => ({ ...layer, ...displayValue, bold: false });
    assert.deepEqual(
      edited.pages.flatMap((page) => page.layers),
      [styled(linkedHeadline), caption, styled(locked), styled(hidden)],
    );
    assert.strictEqual(yield* changeTypographyToken(edited, editHeading), edited);
    const renamed = yield* changeTypographyToken(edited, { ...editHeading, name: "display" });
    assert.strictEqual(renamed.pages, edited.pages);
    assert.strictEqual(renamed.typographyTokens?.[0]?.name, "display");
    assert.deepEqual(yield* readDesign(yield* writeDesign(renamed)), renamed);
    const removed = yield* changeTypographyToken(renamed, { kind: "delete", id: headingToken.id });
    assert.deepEqual(removed.typographyTokens, [bodyToken]);

    for (const item of removed.pages.flatMap((page) => page.layers)) {
      if (item.id === caption.id) assert.deepEqual(item, caption);
      else {
        assert.isUndefined(item.typographyToken);
        assert.strictEqual(item.bold, false);
        assert.deepEqual(item.typography, displayType);
        assert.strictEqual(item.fontSize, displayValue.fontSize);
      }
    }

    const empty = yield* changeTypographyToken(removed, { kind: "delete", id: bodyToken.id });
    assert.isFalse("typographyTokens" in empty);
    assert.deepEqual(yield* readDesign(yield* writeDesign(empty)), empty);
  }),
);

const nonText = [
  makeLayer("rect", "Rectangle"),
  makeLayer("ellipse", "Ellipse"),
  makeLayer("frame", "Frame"),
  makeLayer("group", "Frame", { group: true }),
];

it.effect("refuses inaccessible layers, invalid edits, missing tokens and duplicates", () =>
  Effect.gen(function* () {
    const blocked = [...nonText];

    for (const state of ["locked", "hidden"]) {
      const parent = makeLayer(state, "Frame", { [state]: true });
      blocked.push(
        parent,
        makeLayer(state + "-child", "Text", { parent: parent.id }),
        makeLayer(state + "-text", "Text", { [state]: true }),
      );
    }

    const away = makeLayer("away", "Text");

    const file = withSheet(fileWith(away), {
      ...baseSheet,
      layers: [linkedHeadline, caption, ...blocked],
    });

    const fresh = { ...createHeading, id: missing, name: "Other" };

    const commands: TypographyTokenCommand[] = [
      { ...fresh, id: headingToken.id },
      { ...fresh, name: " " },
      { ...fresh, name: "HEADING" },
      { ...bind, id: missing },
      { ...editHeading, id: missing },
      { ...editHeading, name: " " },
      { ...editHeading, name: "body" },
      { kind: "delete", id: missing },
    ];

    for (const value of invalidValues) commands.push({ ...editHeading, value });

    for (const { id: layerId } of [...blocked, away, makeLayer("absent", "Text")]) {
      commands.push({ ...fresh, layerId }, { ...bind, layerId }, { kind: "detach", layerId });
    }

    for (const command of commands) {
      const error = yield* Effect.flip(changeTypographyToken(file, command));
      assert.isAbove(error.reason.trim().length, 0);
    }
  }),
);

it.effect("reconciles typography and color overrides while keeping text and layout edits", () =>
  Effect.gen(function* () {
    const inkId = ColorTokenId.make("ink");

    const withColor = yield* changeColorToken(baseFile, {
      kind: "create",
      id: inkId,
      name: "Ink",
      layerId: headline.id,
    });

    const file = yield* changeTypographyToken(withColor, createHeading);
    const original: Sheet = { version: 1, name: file.name, layers: activePage(file).layers };

    const preservingEdits = [
      { text: "Revised headline" },
      { x: 42, y: 16 },
      { opacity: 0.75 },
    ] as const;

    for (const patch of preservingEdits) {
      const nextSheet = yield* commit(original, {
        kind: "change",
        edits: new Map([[headline.id, patch]]),
      });

      assert.deepEqual(yield* readSheet(yield* writeSheet(nextSheet)), nextSheet);
      const nextFile = withSheet(file, nextSheet);
      assert.strictEqual(reconcileTokens(nextFile, file), nextFile);
      assert.strictEqual(activePage(nextFile).layers[0]?.typographyToken, headingToken.id);
      assert.strictEqual(activePage(nextFile).layers[0]?.fillToken, inkId);
    }

    const repainted = yield* commit(original, {
      kind: "change",
      edits: new Map([[headline.id, { fill: "#ef4444" }]]),
    });

    const colorOverridden = reconcileTokens(withSheet(file, repainted), file);
    assert.isUndefined(activePage(colorOverridden).layers[0]?.fillToken);
    assert.strictEqual(activePage(colorOverridden).layers[0]?.typographyToken, headingToken.id);
    assert.deepEqual(yield* readDesign(yield* writeDesign(colorOverridden)), colorOverridden);

    const typographyOverrides = [
      { fontSize: 44 },
      { typography: { ...headingType, family: "serif" as const } },
      { typography: { ...headingType, weight: 400 }, bold: false },
      { typography: { ...headingType, italic: true } },
      { typography: { ...headingType, lineHeight: "1.6" } },
      { typography: { ...headingType, letterSpacing: "2px" } },
      { typography: { ...headingType, align: "right" as const } },
    ];

    for (const patch of typographyOverrides) {
      const updated = yield* commit(original, {
        kind: "change",
        edits: new Map([[headline.id, patch]]),
      });

      const detached = reconcileTokens(withSheet(file, updated), file);
      const layer = activePage(detached).layers[0];
      assert.isUndefined(layer?.typographyToken);
      assert.strictEqual(layer?.fillToken, inkId);
      assert.deepEqual(yield* readDesign(yield* writeDesign(detached)), detached);
    }

    const danglingType = makeLayer("dangling-type", "Text", {
      fontSize: bodyToken.value.fontSize,
      typography: bodyType,
    });

    const sizeMismatch = makeLayer("size-mismatch", "Text", {
      fontSize: 24,
      bold: true,
      typography: headingType,
    });

    const styleMismatch = makeLayer("style-mismatch", "Text", {
      fontSize: headingToken.value.fontSize,
      bold: true,
      typography: { ...headingType, family: "monospace" },
    });

    const rectWithType = makeLayer("rect-with-type", "Rectangle");

    const colorStaleOnly = makeLayer("color-stale", "Text", {
      fill: "#abcdef",
      fontSize: headingToken.value.fontSize,
      bold: true,
      typography: headingType,
      typographyToken: headingToken.id,
    });

    const matchingCopy = makeLayer("matching-copy", "Text", {
      fill: "#112233",
      fillToken: inkId,
      fontSize: headingToken.value.fontSize,
      bold: true,
      typography: headingType,
      typographyToken: headingToken.id,
    });

    const pasted: DesignFile = {
      ...file,
      pages: [
        file.pages[0],
        {
          id: PageId.make("pasted"),
          name: "Pasted",
          layers: [
            { ...danglingType, typographyToken: bodyToken.id },
            { ...sizeMismatch, typographyToken: headingToken.id },
            { ...styleMismatch, typographyToken: headingToken.id },
            { ...rectWithType, typographyToken: headingToken.id },
            { ...colorStaleOnly, fillToken: ColorTokenId.make("missing") },
            matchingCopy,
          ],
        },
      ],
    };

    const repaired = reconcileTokens(pasted, file);
    assert.strictEqual(repaired.pages[0], file.pages[0]);
    assert.deepEqual(repaired.pages[1]?.layers, [
      danglingType,
      sizeMismatch,
      styleMismatch,
      rectWithType,
      colorStaleOnly,
      matchingCopy,
    ]);
    assert.strictEqual(reconcileTokens(repaired), repaired);

    const migrated = activePage(fromSheet(original)).layers[0];
    assert.isUndefined(migrated?.fillToken);
    assert.isUndefined(migrated?.typographyToken);
    assert.strictEqual(migrated?.fontSize, headingToken.value.fontSize);
    assert.deepEqual(migrated?.typography, headingType);
  }),
);

it.effect("reads legacy files and rejects duplicates, dangling or inconsistent type bindings", () =>
  Effect.gen(function* () {
    for (const legacy of [baseSheet, baseFile])
      assert.deepEqual(yield* readDesign(JSON.stringify(legacy)), baseFile);
    const linked = { ...firstPage, layers: [linkedHeadline] };

    const invalid: unknown[] = [
      { ...baseSheet, layers: [linkedHeadline] },
      { ...baseSheet, typographyTokens: [headingToken] },
      { ...baseFile, pages: [linked] },
    ];

    for (const other of [
      { ...bodyToken, id: headingToken.id },
      { ...bodyToken, name: "heading" },
      { ...bodyToken, name: "Heading" },
    ]) {
      invalid.push({ ...baseFile, typographyTokens: [headingToken, other] });
    }

    for (const patch of [
      { name: " bad " },
      { id: "BadId" },
      ...invalidValues.map((value) => ({ value })),
    ]) {
      invalid.push({ ...baseFile, typographyTokens: [{ ...headingToken, ...patch }] });
    }

    const malformed: Layer[] = [
      { ...linkedHeadline, typographyToken: missing },
      { ...linkedHeadline, fontSize: 12 },
      { ...linkedHeadline, typography: bodyType },
    ];

    for (const layer of nonText) malformed.push({ ...layer, typographyToken: headingToken.id });

    for (const layer of malformed)
      invalid.push({
        ...baseFile,
        typographyTokens: [headingToken],
        pages: [{ ...firstPage, layers: [layer] }],
      });

    for (const file of invalid)
      assert.isTrue(yield* Effect.isFailure(readDesign(JSON.stringify(file))));
  }),
);
