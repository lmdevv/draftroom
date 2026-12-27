import { Option, Schema } from "effect";
import { aliasRoots } from "./aliases.ts";
import {
  ColorToken,
  NumberVariable,
  ThemeMode,
  ThemeModeId,
  ThemeToken,
  TypographyToken,
} from "./model.ts";

/** Longest token name accepted from the clipboard. */
export const maxTokenNameChars = 120;

/** Largest number of tokens in one copy or paste. */
export const maxTokenCount = 2000;

/** Largest comment written or read. CSS that would need more goes without one. */
const maxTokenCommentChars = 2 * 1024 * 1024;

const maxModes = 256;

const commentStart = "/* Draftroom tokens v1 ";

const commentEnd = " */";

/** One complete token on its way between two files. */
export const CopiedToken = Schema.Union([
  Schema.Struct({ family: Schema.Literal("color"), token: ColorToken }),
  Schema.Struct({ family: Schema.Literal("theme"), token: ThemeToken }),
  Schema.Struct({ family: Schema.Literal("typography"), token: TypographyToken }),
  Schema.Struct({ family: Schema.Literal("number"), token: NumberVariable }),
]);

export type CopiedToken = typeof CopiedToken.Type;

/** Copied tokens in their order, with the theme modes that their values name. */
export type CopiedTokens = {
  readonly modes: readonly ThemeMode[];
  /** The mode whose values the CSS lines show. */
  readonly shown: ThemeModeId | null;
  readonly tokens: readonly CopiedToken[];
};

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

/** The same name limits as a pasted CSS variable has. */
function isTokenName(name: string): boolean {
  return name.length <= maxTokenNameChars && !/\p{Cc}/u.test(name);
}

/** Tokens can only follow a token of their own group. */
function groupOf({ family, token }: CopiedToken): string {
  return family === "theme" ? token.kind : family;
}

/** Links to tokens outside the copy are fine. Pasting decides whether they still hold. */
function hasSoundAliases(tokens: readonly CopiedToken[]): boolean {
  const groups = new Map(tokens.map((item) => [item.family + ":" + item.token.id, groupOf(item)]));

  const links = tokens.map((item) => {
    const id = item.family + ":" + item.token.id;
    const alias = item.token.alias === undefined ? "" : item.family + ":" + item.token.alias;
    const group = groups.get(alias);

    if (group === undefined) return { id };

    return { id, alias, sameGroup: group === groupOf(item) };
  });

  return links.every((link) => link.sameGroup !== false) && aliasRoots(links) !== undefined;
}

function isSound({ modes, shown, tokens }: CopiedTokens): boolean {
  const modeIds = new Set(modes.map(({ id }) => id));

  return (
    unique(modes.map(({ id }) => id)) &&
    unique(modes.map(({ name }) => name.toLowerCase())) &&
    modes.every(({ name }) => isTokenName(name)) &&
    (shown === null || modeIds.has(shown)) &&
    unique(tokens.map(({ family, token }) => family + ":" + token.id)) &&
    tokens.every(({ token }) => {
      const named = (token.overrides ?? []).map(({ modeId }) => modeId);

      return isTokenName(token.name) && unique(named) && named.every((id) => modeIds.has(id));
    }) &&
    hasSoundAliases(tokens)
  );
}

const CopiedTokensJson = Schema.fromJsonString(
  Schema.Struct({
    modes: Schema.Array(ThemeMode).check(Schema.isMaxLength(maxModes)),
    shown: Schema.NullOr(ThemeModeId),
    tokens: Schema.Array(CopiedToken).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(maxTokenCount),
    ),
  }).check(Schema.makeFilter(isSound)),
);

const encodeCopied = Schema.encodeOption(CopiedTokensJson);

const decodeCopied = Schema.decodeOption(CopiedTokensJson, { onExcessProperty: "error" });

/** Write the complete tokens as one CSS comment. Tokens past the limits give no comment. */
export function writeTokenComment(copied: CopiedTokens): string | undefined {
  const json = Option.getOrUndefined(encodeCopied(copied));

  if (json === undefined) return undefined;

  // A name must not end the comment or a surrounding style element. JSON reads both the same.
  const comment =
    commentStart + json.replaceAll("*/", "*\\/").replaceAll("<", "\\u003c") + commentEnd;

  return comment.length > maxTokenCommentChars ? undefined : comment;
}

/** Take the first token comment out of pasted CSS. A cut off comment is dropped. */
export function splitTokenComment(text: string) {
  const start = text.indexOf(commentStart);

  if (start === -1) return { css: text, json: undefined };
  const end = text.indexOf("*/", start + commentStart.length);

  if (end === -1) return { css: text.slice(0, start), json: undefined };

  return {
    css: text.slice(0, start) + text.slice(end + 2),
    json: text.slice(start + commentStart.length, end),
  };
}

/** Read an untrusted token comment. Returns undefined unless all of it is valid. */
export function readTokenComment(json: string): CopiedTokens | undefined {
  return json.length > maxTokenCommentChars ? undefined : Option.getOrUndefined(decodeCopied(json));
}
