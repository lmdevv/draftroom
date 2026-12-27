import { Effect, Equal, Predicate, Schema } from "effect";
import { aliasRoots, type Token } from "./aliases.ts";
import {
  ColorToken,
  NumberVariable,
  ThemeMode,
  ThemeModeId,
  ThemeToken,
  themeTokenKinds,
  TypographyToken,
  type ThemeTokenKind,
} from "./model.ts";
import { isDesign, type DesignFile } from "./pages.ts";
import {
  decodeColor,
  decodeDimension,
  decodeTypography,
  encodeColor,
  encodeDimension,
  encodeTypography,
} from "./token-values.ts";

class TokenFileError extends Schema.TaggedError<
  TokenFileError,
  { readonly brand: unique symbol }
>()("TokenFileError", { reason: Schema.String }) {}

const namespace = "org.draftroom";

const library = Schema.Struct({
  version: Schema.Literal(1),
  themeModes: Schema.optionalKey(Schema.Array(ThemeMode)),
  themeMode: Schema.optionalKey(ThemeModeId),
});

const metadata = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  order: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  kind: Schema.optionalKey(Schema.Literals(themeTokenKinds)),
  rawValue: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
  overrides: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  style: Schema.optionalKey(TypographyToken.fields.value),
});

const themeTokenGroupNames: Readonly<
  Record<ThemeTokenKind, { readonly group: string; readonly dtcgType: string }>
> = {
  opacity: { group: "Opacity", dtcgType: "number" },
  radius: { group: "Radius", dtcgType: "dimension" },
  spacing: { group: "Spacing", dtcgType: "dimension" },
  container: { group: "Container", dtcgType: "dimension" },
  breakpoint: { group: "Breakpoint", dtcgType: "dimension" },
  fontFamily: { group: "FontFamily", dtcgType: "fontFamily" },
  fontWeight: { group: "FontWeight", dtcgType: "fontWeight" },
  fontSize: { group: "FontSize", dtcgType: "dimension" },
  lineHeight: { group: "LineHeight", dtcgType: "number" },
  letterSpacing: { group: "LetterSpacing", dtcgType: "dimension" },
};

function encodeThemeTokenValue(token: ThemeToken): Schema.Json {
  switch (token.kind) {
    case "opacity":
      return token.value / 100;
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return encodeDimension(token.value);
    case "fontFamily":
    case "fontWeight":
      return token.value;
    case "lineHeight":
      return token.value === "auto" ? 1.2 : Number.parseFloat(token.value);
    case "letterSpacing":
      return encodeDimension(Number.parseFloat(token.value));
  }

  return token satisfies never;
}

function segment(name: string) {
  return name.trim().replace(/[%.$}{]/g, (char) => "%" + char.charCodeAt(0).toString(16)) || "%";
}

type GroupExtra = {
  readonly kind: ThemeTokenKind;
  readonly rawValue?: ThemeToken["value"];
};

function encodeGroup<Value>(
  items: readonly Token<string, Value>[],
  family: string,
  type: string,
  encode: (value: Value) => Schema.Json,
  extra?: (item: Token<string, Value>) => GroupExtra,
) {
  const paths = new Map<string, string>();
  const root = new Map<string, unknown>();
  const groups = new Map<string, Map<string, unknown>>([[family, root]]);

  const branches: { parent: Map<string, unknown>; key: string; children: Map<string, unknown> }[] =
    [];

  const entries = items.map((item, order) => {
    const names = item.name.split("/").map(segment);
    const leaf = names.pop() ?? item.id;
    let path = family;
    let parent = root;

    for (const key of names) {
      path += "." + key;
      let children = groups.get(path);

      if (!children) {
        children = new Map();
        branches.push({ parent, key, children });
        groups.set(path, children);
        parent.set(key, null);
      }

      parent = children;
    }

    return { item, order, parent, path, leaf };
  });

  for (const entry of entries) {
    const child = groups.get(entry.path + "." + entry.leaf);

    if (child) {
      entry.path += "." + entry.leaf;
      entry.parent = child;
      entry.leaf = "$root";
    }

    while (entry.parent.has(entry.leaf))
      entry.leaf = entry.item.id + "-" + (entry.leaf === "$root" ? "root" : entry.leaf);
    entry.parent.set(entry.leaf, null);
    paths.set(entry.item.id, entry.path + "." + entry.leaf);
  }

  for (const { item, order, parent, leaf } of entries) {
    const { id, name, alias, value, overrides } = item;
    const extraMeta = extra?.(item);

    parent.set(leaf, {
      $type: type,
      $value: alias === undefined ? encode(value) : "{" + paths.get(alias) + "}",
      $extensions: {
        [namespace]: {
          id,
          name,
          order,
          ...(extraMeta !== undefined && {
            kind: extraMeta.kind,
            ...(extraMeta.rawValue !== undefined && { rawValue: extraMeta.rawValue }),
          }),
          ...(alias === undefined && {
            ...(overrides && { overrides }),
            ...(type === "typography" && { style: value }),
          }),
        },
      },
    });
  }

  for (const { parent, key, children } of branches.toReversed())
    parent.set(key, Object.fromEntries(children));

  return Object.fromEntries(root);
}

/** Standard values and aliases remain usable without the extension for modes and editor-only type settings. */
export function exportTokens(file: DesignFile) {
  const typedGroups: [string, ReturnType<typeof encodeGroup>][] = [];

  for (const kind of themeTokenKinds) {
    const items = file.themeTokens?.filter((token) => token.kind === kind) ?? [];

    if (items.length === 0) continue;
    const { group, dtcgType } = themeTokenGroupNames[kind];

    const entries: Token<string, ThemeToken["value"]>[] = items.map((item) => ({
      id: item.id,
      name: item.name,
      value: item.value,
      ...(item.alias !== undefined && { alias: item.alias }),
      ...(item.overrides !== undefined && {
        overrides: item.overrides.map((entry) => ({ modeId: entry.modeId, value: entry.value })),
      }),
    }));

    typedGroups.push([
      group,
      encodeGroup(
        entries,
        group,
        dtcgType,
        (value) => {
          const sample = items.find((item) => item.value === value);

          return sample ? encodeThemeTokenValue(sample) : value;
        },
        (item) => ({
          kind,
          ...(item.alias === undefined && { rawValue: item.value }),
        }),
      ),
    ]);
  }

  return Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
    $extensions: {
      [namespace]: { version: 1, themeModes: file.themeModes, themeMode: file.themeMode },
    },
    ...(file.colorTokens && {
      Colors: encodeGroup(file.colorTokens, "Colors", "color", encodeColor),
    }),
    ...(file.numberVariables && {
      Dimensions: encodeGroup(file.numberVariables, "Dimensions", "dimension", encodeDimension),
    }),
    ...(file.typographyTokens && {
      Typography: encodeGroup(file.typographyTokens, "Typography", "typography", encodeTypography),
    }),
    ...Object.fromEntries(typedGroups),
  });
}

type Entry = {
  id: string;
  alias?: string;
  type: unknown;
  value: Schema.Json;
  name: string;
  tokenId: string;
  meta?: typeof metadata.Type;
};

function extension<S extends Schema.Constraint>(node: Schema.JsonObject, schema: S) {
  const extra = node.$extensions;

  if (extra === undefined) return Effect.undefined;

  if (!Predicate.isObject(extra)) return Effect.fail("Invalid token extensions.");

  if (!Object.hasOwn(extra, namespace)) return Effect.undefined;

  return Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" })(extra[namespace]).pipe(
    Effect.mapError(() => "Invalid Draftroom token metadata."),
  );
}

function isGroup(input: Schema.Json): input is Schema.JsonObject {
  return Predicate.isObject(input);
}

const flatten = Effect.fn("tokens.flatten")(function* (tree: Schema.JsonObject) {
  const entries: Entry[] = [];

  const pending: { node: Schema.JsonObject; path: string[]; type: unknown }[] = [
    { node: tree, path: [], type: undefined },
  ];

  while (pending.length) {
    const group = pending.pop();

    if (!group) break;
    const { node, path } = group;
    const type = node.$type === undefined ? group.type : node.$type;
    const id = path.join(".");

    const children = Object.entries(node).filter(
      ([key]) => !["$type", "$extensions", "$description", "$deprecated"].includes(key),
    );

    if (Object.hasOwn(node, "$value")) {
      if (!id || children.length !== 1 || node.$value === undefined)
        return yield* Effect.fail("A token cannot also contain child tokens.");
      const meta = yield* extension(node, metadata);
      const value = node.$value;
      const alias = Predicate.isString(value) ? /^\{([^{}]+)\}$/.exec(value)?.[1] : undefined;

      if (alias !== undefined && (meta?.style || meta?.overrides))
        return yield* Effect.fail("Aliases cannot override their source.");
      const name = meta?.name ?? path.join(" / ");

      const tokenId =
        meta?.id ??
        "import-" + Array.from(id, (char) => char.codePointAt(0)?.toString(16)).join("-");

      entries.push({
        id,
        type,
        name,
        tokenId,
        value,
        ...(alias !== undefined && { alias }),
        ...(meta && { meta }),
      });
      continue;
    }

    for (const [key, child] of children.toReversed()) {
      if (
        !key.trim() ||
        (key.startsWith("$") && key !== "$root") ||
        /[.{}]/.test(key) ||
        !isGroup(child) ||
        (key === "$root" && !Object.hasOwn(child, "$value"))
      )
        return yield* Effect.fail(
          "Invalid token group or unsupported property at " + [...path, key].join(".") + ".",
        );
      pending.push({ node: child, path: [...path, key], type });
    }
  }

  return entries.toSorted((a, b) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0));
});

function merge<T extends { id: string; name: string }>(
  before: readonly T[] = [],
  incoming: readonly T[] = [],
) {
  const existing = new Map(before.map((item) => [item.id, item]));
  const names = new Set(before.map((item) => item.name.toLowerCase()));
  const seen = new Set<string>();
  const additions: T[] = [];

  for (const item of incoming) {
    if (seen.has(item.id)) return Effect.fail("Duplicate token or mode ID.");
    seen.add(item.id);
    const old = existing.get(item.id);

    if (old && Equal.equals(item, old)) continue;

    if (old || names.has(item.name.toLowerCase()))
      return Effect.fail("Token or mode already exists: " + item.name);
    names.add(item.name.toLowerCase());
    additions.push(item);
  }

  return Effect.succeed(additions.length ? [...before, ...additions] : before);
}

function mergeThemeTokenList(
  before: readonly ThemeToken[] = [],
  incoming: readonly ThemeToken[] = [],
) {
  const existing = new Map(before.map((item) => [item.id, item]));
  const namesByKind = new Map<string, Set<string>>();

  for (const item of before) {
    let names = namesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      namesByKind.set(item.kind, names);
    }

    names.add(item.name.toLowerCase());
  }

  const seen = new Set<string>();
  const additions: ThemeToken[] = [];

  for (const item of incoming) {
    if (seen.has(item.id)) return Effect.fail("Duplicate token or mode ID.");
    seen.add(item.id);
    const old = existing.get(item.id);

    if (old && Equal.equals(item, old)) continue;
    let names = namesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      namesByKind.set(item.kind, names);
    }

    if (old || names.has(item.name.toLowerCase()))
      return Effect.fail("Token or mode already exists: " + item.name);
    names.add(item.name.toLowerCase());
    additions.push(item);
  }

  return Effect.succeed(additions.length ? [...before, ...additions] : before);
}

const decodeFile = Effect.fn("tokens.decode")(function* (file: DesignFile, source: string) {
  const tree = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.JsonObject))(source).pipe(
    Effect.mapError(() => "Choose a design tokens JSON object."),
  );

  const settings = yield* extension(tree, library);
  const entries = yield* flatten(tree);

  if (!entries.length) return yield* Effect.fail("No tokens found.");
  const roots = aliasRoots(entries);

  if (!roots) return yield* Effect.fail("Token aliases contain a missing reference or a cycle.");
  const ids = new Map(entries.map((entry) => [entry.id, entry.tokenId]));
  const colors: ColorToken[] = [];
  const numbers: NumberVariable[] = [];
  const styles: TypographyToken[] = [];
  const typed: ThemeToken[] = [];

  for (const entry of entries) {
    const root = roots.get(entry.id);

    if (!root || (entry.type !== undefined && entry.type !== root.type))
      return yield* Effect.fail("Alias type mismatch at " + entry.id + ".");

    const fields = {
      id: entry.tokenId,
      name: entry.name,
      ...(entry.alias !== undefined && { alias: ids.get(entry.alias) }),
      ...(root.meta?.overrides && { overrides: root.meta.overrides }),
    };

    const invalid = () => "Invalid token or overrides at " + entry.id + ".";
    const style = root.meta?.style;

    if (style && (root.type !== "typography" || !Equal.equals(encodeTypography(style), root.value)))
      return yield* Effect.fail(invalid());

    const typedKind = entry.meta?.kind ?? root.meta?.kind;

    if (typedKind !== undefined) {
      if (root.meta?.kind !== undefined && root.meta.kind !== typedKind)
        return yield* Effect.fail("Alias type mismatch at " + entry.id + ".");

      let value: unknown = root.meta?.rawValue;

      if (value === undefined) {
        if (
          typedKind === "radius" ||
          typedKind === "spacing" ||
          typedKind === "container" ||
          typedKind === "breakpoint" ||
          typedKind === "fontSize"
        ) {
          value = yield* decodeDimension(root.value);
        } else if (typedKind === "opacity" && Predicate.isNumber(root.value)) {
          value = root.value * 100;
        } else {
          value = root.value;
        }
      }

      typed.push(
        yield* Schema.decodeUnknownEffect(ThemeToken, { onExcessProperty: "error" })({
          ...fields,
          kind: typedKind,
          value,
        }).pipe(Effect.mapError(invalid)),
      );
      continue;
    }

    switch (root.type) {
      case "color": {
        const value = yield* decodeColor(root.value);
        colors.push(
          yield* Schema.decodeUnknownEffect(ColorToken, { onExcessProperty: "error" })({
            ...fields,
            value,
          }).pipe(Effect.mapError(invalid)),
        );
        break;
      }

      case "dimension": {
        const value = yield* decodeDimension(root.value);
        numbers.push(
          yield* Schema.decodeUnknownEffect(NumberVariable, { onExcessProperty: "error" })({
            ...fields,
            value,
          }).pipe(Effect.mapError(invalid)),
        );
        break;
      }

      case "typography": {
        const value = style ?? (yield* decodeTypography(root.value));
        styles.push(
          yield* Schema.decodeUnknownEffect(TypographyToken, { onExcessProperty: "error" })({
            ...fields,
            value,
          }).pipe(Effect.mapError(invalid)),
        );
        break;
      }

      default:
        return yield* Effect.fail("Unsupported token type at " + entry.id + ".");
    }
  }

  const themeModes = yield* merge(file.themeModes, settings?.themeModes);
  const colorTokens = yield* merge(file.colorTokens, colors);
  const numberVariables = yield* merge(file.numberVariables, numbers);
  const typographyTokens = yield* merge(file.typographyTokens, styles);
  const themeTokens = yield* mergeThemeTokenList(file.themeTokens, typed);

  const empty = ![
    file.themeModes,
    file.colorTokens,
    file.numberVariables,
    file.typographyTokens,
    file.themeTokens,
  ].some((items) => (items?.length ?? 0) > 0);

  const next = {
    ...file,
    ...(themeModes.length && { themeModes }),
    ...(empty && settings?.themeMode && { themeMode: settings.themeMode }),
    ...(colorTokens.length && { colorTokens }),
    ...(numberVariables.length && { numberVariables }),
    ...(typographyTokens.length && { typographyTokens }),
    ...(themeTokens.length && { themeTokens }),
  };

  if (
    (settings?.themeMode &&
      settings.themeModes?.some((mode) => mode.id === settings.themeMode) !== true) ||
    !isDesign(next)
  )
    return yield* Effect.fail("Invalid theme or token definitions.");

  return Equal.equals(file, next) ? file : next;
});

/** Merge an entire library atomically. Existing definitions and the artwork remain intact. */
export const importTokens = Effect.fn("tokens.import")(function* (
  file: DesignFile,
  source: string,
) {
  return yield* decodeFile(file, source).pipe(
    Effect.mapError((reason) => new TokenFileError({ reason })),
  );
});
