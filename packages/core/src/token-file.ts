import { Effect, Equal, Option, Predicate, Result, Schema } from "effect";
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
  decodeThemeValue,
  decodeTypography,
  encodeColor,
  encodeDimension,
  encodeThemeValue,
  encodeTypography,
  mergeTypography,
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

const themeTokenGroupNames: Readonly<Record<ThemeTokenKind, string>> = {
  opacity: "Opacity",
  radius: "Radius",
  spacing: "Spacing",
  container: "Container",
  breakpoint: "Breakpoint",
  fontFamily: "FontFamily",
  fontWeight: "FontWeight",
  fontSize: "FontSize",
  lineHeight: "LineHeight",
  letterSpacing: "LetterSpacing",
};

function segment(name: string) {
  return name.trim().replace(/[%.$}{]/g, (char) => "%" + char.charCodeAt(0).toString(16)) || "%";
}

type GroupExtra = {
  readonly kind: ThemeTokenKind;
  readonly rawValue?: ThemeToken["value"];
};

function encodeGroup<Item extends Token<string, unknown>>(
  items: readonly Item[],
  family: string,
  encode: (item: Item) => { readonly type: string; readonly value: Schema.Json },
  extra?: (item: Item) => GroupExtra,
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
    const encoded = encode(item);

    parent.set(leaf, {
      $type: encoded.type,
      $value: alias === undefined ? encoded.value : "{" + paths.get(alias) + "}",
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
            ...(encoded.type === "typography" && { style: value }),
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
    const group = themeTokenGroupNames[kind];

    typedGroups.push([
      group,
      encodeGroup(items, group, encodeThemeValue, (item) => ({
        kind,
        ...(item.alias === undefined && { rawValue: item.value }),
      })),
    ]);
  }

  return Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))({
    $extensions: {
      [namespace]: { version: 1, themeModes: file.themeModes, themeMode: file.themeMode },
    },
    ...(file.colorTokens && {
      Colors: encodeGroup(file.colorTokens, "Colors", ({ value }) => ({
        type: "color",
        value: encodeColor(value),
      })),
    }),
    ...(file.numberVariables && {
      Dimensions: encodeGroup(file.numberVariables, "Dimensions", ({ value }) => ({
        type: "dimension",
        value: encodeDimension(value),
      })),
    }),
    ...(file.typographyTokens && {
      Typography: encodeGroup(file.typographyTokens, "Typography", ({ value }) => ({
        type: "typography",
        value: encodeTypography(value),
      })),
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

const decodeStored = Schema.decodeUnknownOption(ThemeToken);

/** The value that Draftroom exported, unless another tool has edited the standard one since. */
const readThemeValue = Effect.fn("tokens.readThemeValue")(function* (
  kind: ThemeTokenKind,
  root: Entry,
) {
  const stored = Option.getOrUndefined(
    decodeStored({ id: "stored", name: "Stored", kind, value: root.meta?.rawValue }),
  );

  if (stored !== undefined && Equal.equals(encodeThemeValue(stored).value, root.value))
    return stored.value;

  return yield* decodeThemeValue(kind, root.value);
});

/** The format has one type for every plain number, so its name says what the number means. */
function numberKind(id: string): ThemeTokenKind | undefined {
  if (/opacity|alpha/i.test(id)) return "opacity";

  if (/line[-_ ]?height|leading/i.test(id)) return "lineHeight";

  return /weight/i.test(id) ? "fontWeight" : undefined;
}

function themeKindOf(entry: Entry): ThemeTokenKind | undefined {
  if (entry.meta?.kind !== undefined) return entry.meta.kind;

  if (entry.type === "fontFamily" || entry.type === "fontWeight") return entry.type;

  return entry.type === "number" ? numberKind(entry.id) : undefined;
}

type DecodedToken =
  | { readonly family: "color"; readonly token: ColorToken }
  | { readonly family: "number"; readonly token: NumberVariable }
  | { readonly family: "typography"; readonly token: TypographyToken }
  | { readonly family: "theme"; readonly token: ThemeToken };

const strict = { onExcessProperty: "error" } as const;

/** Fails with a reason when Draftroom has no token that can hold the value. */
const decodeEntry = Effect.fn("tokens.decodeEntry")(function* (
  entry: Entry,
  root: Entry,
  alias: string | undefined,
): Effect.fn.Return<DecodedToken, string> {
  const fields = {
    id: entry.tokenId,
    name: entry.name,
    ...(alias !== undefined && { alias }),
    ...(root.meta?.overrides && { overrides: root.meta.overrides }),
  };

  const invalid = Effect.mapError(() => "Invalid token or overrides.");
  const kind = themeKindOf(root);

  if (kind !== undefined) {
    const value = yield* readThemeValue(kind, root);

    return {
      family: "theme",
      token: yield* Schema.decodeUnknownEffect(
        ThemeToken,
        strict,
      )({ ...fields, kind, value }).pipe(invalid),
    };
  }

  switch (root.type) {
    case "color": {
      const value = yield* decodeColor(root.value);

      return {
        family: "color",
        token: yield* Schema.decodeUnknownEffect(
          ColorToken,
          strict,
        )({ ...fields, value }).pipe(invalid),
      };
    }

    case "number":
    case "dimension": {
      const value = root.type === "number" ? root.value : yield* decodeDimension(root.value);

      return {
        family: "number",
        token: yield* Schema.decodeUnknownEffect(
          NumberVariable,
          strict,
        )({
          ...fields,
          value,
        }).pipe(invalid),
      };
    }

    case "typography": {
      const style = root.meta?.style;

      const value = yield* style === undefined
        ? decodeTypography(root.value)
        : mergeTypography(style, root.value);

      return {
        family: "typography",
        token: yield* Schema.decodeUnknownEffect(
          TypographyToken,
          strict,
        )({
          ...fields,
          value,
        }).pipe(invalid),
      };
    }

    default:
      return yield* Effect.fail("Unsupported token type.");
  }
});

/** One token that the file has and Draftroom cannot hold. */
type SkippedToken = { readonly path: string; readonly reason: string };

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
  const skipped: SkippedToken[] = [];

  for (const entry of entries) {
    const root = roots.get(entry.id);
    const kind = entry.meta?.kind;

    if (
      !root ||
      (kind === undefined
        ? entry.type !== undefined && entry.type !== root.type
        : kind !== themeKindOf(root))
    )
      return yield* Effect.fail("Alias type mismatch at " + entry.id + ".");

    if (root.meta?.style !== undefined && root.type !== "typography")
      return yield* Effect.fail("Invalid token or overrides at " + entry.id + ".");

    const decoded = yield* Effect.result(
      decodeEntry(entry, root, entry.alias === undefined ? undefined : ids.get(entry.alias)),
    );

    if (Result.isFailure(decoded)) {
      skipped.push({ path: entry.id, reason: decoded.failure });
      continue;
    }

    const { success } = decoded;

    if (success.family === "color") colors.push(success.token);
    else if (success.family === "number") numbers.push(success.token);
    else if (success.family === "typography") styles.push(success.token);
    else typed.push(success.token);
  }

  const [first] = skipped;

  if (first !== undefined && skipped.length === entries.length)
    return yield* Effect.fail("No token could be read. " + first.path + ": " + first.reason);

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

  return { design: Equal.equals(file, next) ? file : next, skipped };
});

/**
 * Merge a library atomically. Existing definitions and the artwork remain intact.
 *
 * Tokens whose type or value Draftroom cannot hold are left out and listed. A broken reference or a
 * conflicting name still refuses the whole file, since a partial library would look complete.
 */
export const importTokens = Effect.fn("tokens.import")(function* (
  file: DesignFile,
  source: string,
) {
  return yield* decodeFile(file, source).pipe(
    Effect.mapError((reason) => new TokenFileError({ reason })),
  );
});
