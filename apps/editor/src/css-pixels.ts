import { layerItemStyles, splitTopLevel, type Layer, type Point } from "@draftroom/core";

/** Context used to resolve relative CSS length units into computed pixels at import. */
export type CssLengthContext = {
  readonly fontSize?: number | undefined;
  readonly rootFontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly viewportWidth?: number | undefined;
  readonly viewportHeight?: number | undefined;
  readonly percentBasis?: number | undefined;
};

/** Read a CSS length in pixels. Any other unit gives undefined. */
export function pixels(value: string): number | undefined {
  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return undefined;
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : undefined;
}

function defaultViewportWidth(): number {
  return typeof window !== "undefined" &&
    Number.isFinite(window.innerWidth) &&
    window.innerWidth > 0
    ? window.innerWidth
    : 1440;
}

function defaultViewportHeight(): number {
  return typeof window !== "undefined" &&
    Number.isFinite(window.innerHeight) &&
    window.innerHeight > 0
    ? window.innerHeight
    : 900;
}

function tidyPx(value: number): number {
  const rounded = Number(value.toFixed(4));

  return Object.is(rounded, -0) ? 0 : rounded;
}

const unitPattern =
  /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|vw|vh|vmin|vmax|svw|svh|dvw|dvh|lvw|lvh|lh|rlh|ch|ex|pt|%)?$/i;

function resolveAtom(
  token: string,
  ctx: CssLengthContext,
  allowUnitless: boolean,
): number | undefined {
  const trimmed = token.trim();

  if (trimmed === "") return undefined;

  if (/^(?:calc|min|max|clamp)\(/i.test(trimmed)) return evalMathFunction(trimmed, ctx, 0);

  const match = unitPattern.exec(trimmed);

  if (match?.[1] === undefined) return undefined;
  const n = Number.parseFloat(match[1]);

  if (!Number.isFinite(n)) return undefined;
  const unit = match[2]?.toLowerCase();

  if (unit === undefined) {
    if (allowUnitless || n === 0) return n === 0 ? 0 : n;

    return undefined;
  }

  const rootFont = ctx.rootFontSize ?? 16;
  const font = ctx.fontSize ?? 16;

  switch (unit) {
    case "px":
      return n;
    case "rem":
      return n * rootFont;
    case "em":
      return n * font;
    case "lh":
      return n * (ctx.lineHeight ?? font * 1.2);
    case "rlh":
      return n * (rootFont * 1.2);
    case "ch":
    case "ex":
      return n * font * 0.5;
    case "pt":
      return (n * 96) / 72;
    case "vw":
    case "svw":
    case "dvw":
    case "lvw":
      return (n / 100) * (ctx.viewportWidth ?? defaultViewportWidth());
    case "vh":
    case "svh":
    case "dvh":
    case "lvh":
      return (n / 100) * (ctx.viewportHeight ?? defaultViewportHeight());
    case "vmin":
      return (
        (n / 100) *
        Math.min(
          ctx.viewportWidth ?? defaultViewportWidth(),
          ctx.viewportHeight ?? defaultViewportHeight(),
        )
      );
    case "vmax":
      return (
        (n / 100) *
        Math.max(
          ctx.viewportWidth ?? defaultViewportWidth(),
          ctx.viewportHeight ?? defaultViewportHeight(),
        )
      );
    case "%":
      return ctx.percentBasis === undefined ? undefined : (n / 100) * ctx.percentBasis;
    default:
      return undefined;
  }
}

type CalcToken =
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "op"; readonly op: "+" | "-" | "*" | "/" }
  | { readonly kind: "lparen" }
  | { readonly kind: "rparen" };

function tokenizeMathExpr(
  expr: string,
  ctx: CssLengthContext,
  depth: number,
): readonly CalcToken[] | undefined {
  if (depth > 6) return undefined;
  const tokens: CalcToken[] = [];
  let pos = 0;

  while (pos < expr.length) {
    while (pos < expr.length && /\s/.test(expr[pos] ?? "")) pos += 1;

    if (pos >= expr.length) break;

    const rest = expr.slice(pos);
    const fnMatch = /^(calc|min|max|clamp)\(/i.exec(rest);

    if (fnMatch !== null) {
      const openPos = pos + fnMatch[0].length - 1;
      let nested = 1;
      let cursor = openPos + 1;

      while (cursor < expr.length && nested > 0) {
        if (expr[cursor] === "(") nested += 1;
        else if (expr[cursor] === ")") nested -= 1;
        cursor += 1;
      }

      if (nested !== 0) return undefined;
      const value = evalMathFunction(expr.slice(pos, cursor), ctx, depth + 1);

      if (value === undefined) return undefined;
      tokens.push({ kind: "num", value });
      pos = cursor;
      continue;
    }

    const ch = expr[pos];

    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      pos += 1;
      continue;
    }

    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      pos += 1;
      continue;
    }

    const prev = tokens.at(-1);
    const expectsBinaryOp = prev !== undefined && (prev.kind === "num" || prev.kind === "rparen");

    if (expectsBinaryOp && (ch === "+" || ch === "-" || ch === "*" || ch === "/")) {
      tokens.push({ kind: "op", op: ch });
      pos += 1;
      continue;
    }

    const atomMatch =
      /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vw|vh|vmin|vmax|svw|svh|dvw|dvh|lvw|lvh|lh|rlh|ch|ex|pt|%)?)/i.exec(
        rest,
      );

    if (atomMatch?.[1] === undefined) return undefined;
    const value = resolveAtom(atomMatch[1], ctx, true);

    if (value === undefined) return undefined;
    tokens.push({ kind: "num", value });
    pos += atomMatch[1].length;
  }

  return tokens;
}

function evalCalcTokens(tokens: readonly CalcToken[]): number | undefined {
  let index = 0;

  function parseAddSub(): number | undefined {
    let left = parseMulDiv();

    if (left === undefined) return undefined;

    while (index < tokens.length) {
      const tok = tokens[index];

      if (tok?.kind !== "op" || (tok.op !== "+" && tok.op !== "-")) break;
      index += 1;
      const right = parseMulDiv();

      if (right === undefined) return undefined;
      left = tok.op === "+" ? left + right : left - right;
    }

    return left;
  }

  function parseMulDiv(): number | undefined {
    let left = parsePrimary();

    if (left === undefined) return undefined;

    while (index < tokens.length) {
      const tok = tokens[index];

      if (tok?.kind !== "op" || (tok.op !== "*" && tok.op !== "/")) break;
      index += 1;
      const right = parsePrimary();

      if (right === undefined) return undefined;

      if (tok.op === "/") {
        if (right === 0) return undefined;
        left /= right;
      } else {
        left *= right;
      }
    }

    return left;
  }

  function parsePrimary(): number | undefined {
    const tok = tokens[index];

    if (tok === undefined) return undefined;

    if (tok.kind === "num") {
      index += 1;

      return tok.value;
    }

    if (tok.kind === "lparen") {
      index += 1;
      const inner = parseAddSub();

      if (inner === undefined || tokens[index]?.kind !== "rparen") return undefined;
      index += 1;

      return inner;
    }

    return undefined;
  }

  const result = parseAddSub();

  if (result === undefined || index !== tokens.length || !Number.isFinite(result)) return undefined;

  return result;
}

function evalMathFunction(raw: string, ctx: CssLengthContext, depth: number): number | undefined {
  if (depth > 6) return undefined;
  const match = /^(calc|min|max|clamp)\((.+)\)$/i.exec(raw.trim());

  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const fn = match[1].toLowerCase();
  const args = splitTopLevel(match[2].trim(), ",");

  if (args === undefined || args.length === 0) return undefined;

  const evalArg = (arg: string): number | undefined => {
    const tokens = tokenizeMathExpr(arg, ctx, depth + 1);

    return tokens === undefined ? undefined : evalCalcTokens(tokens);
  };

  if (fn === "calc") {
    return args.length === 1 && args[0] !== undefined ? evalArg(args[0]) : undefined;
  }

  if (fn === "min" || fn === "max") {
    const values: number[] = [];

    for (const arg of args) {
      const v = evalArg(arg);

      if (v === undefined) return undefined;
      values.push(v);
    }

    return fn === "min" ? Math.min(...values) : Math.max(...values);
  }

  if (fn === "clamp" && args.length === 3) {
    const lo = evalArg(args[0] ?? "");
    const mid = evalArg(args[1] ?? "");
    const hi = evalArg(args[2] ?? "");

    if (lo === undefined || mid === undefined || hi === undefined) return undefined;

    return Math.max(lo, Math.min(mid, hi));
  }

  return undefined;
}

/**
 * Resolve CSS lengths (`px`, `rem`, `em`, `vw`, `vh`, `lh`, `ch`, `pt`, and `calc()`/`min()`/`max()`/`clamp()`)
 * into a computed pixel number at import. Plain percentages return `undefined` unless `percentBasis` is supplied.
 */
export function resolveCssPixels(value: string, ctx: CssLengthContext = {}): number | undefined {
  const trimmed = value.trim();

  if (trimmed === "") return undefined;

  // Keep plain percentages handled by relative sizing unless explicitly resolved inside calc/min/max/clamp.
  if (ctx.percentBasis === undefined && /^-?(?:\d+\.?\d*|\.\d+)%$/.test(trimmed)) return undefined;

  const direct = pixels(trimmed);

  if (direct !== undefined) return direct;

  const resolved = resolveAtom(trimmed, ctx, false);

  return resolved === undefined || !Number.isFinite(resolved) ? undefined : tidyPx(resolved);
}

/**
 * Resolve the visual `(x, y)` pixel shift applied by a layer's active `translate` and
 * `transform: translate*(...)` declarations, so converting a flow child into fixed coordinates
 * keeps it in the exact same painted spot without double-applying the translation.
 */
export function resolvedTranslateOffset(layer: Layer): Point {
  const item = layerItemStyles(layer);
  const fontSize = layer.kind === "Text" ? layer.fontSize : 16;
  let x = 0;
  let y = 0;

  const ctxX: CssLengthContext = { fontSize, rootFontSize: 16, percentBasis: layer.width };
  const ctxY: CssLengthContext = { fontSize, rootFontSize: 16, percentBasis: layer.height };

  if (item.translate !== undefined && item.translate.toLowerCase() !== "none") {
    const tokens = splitTopLevel(item.translate.trim(), " ");

    if (tokens?.[0] !== undefined) x += resolveCssPixels(tokens[0], ctxX) ?? 0;

    if (tokens?.[1] !== undefined) y += resolveCssPixels(tokens[1], ctxY) ?? 0;
  }

  if (item.transform !== undefined) {
    const tokens = splitTopLevel(item.transform.trim(), " ") ?? [];

    for (const token of tokens) {
      const open = token.indexOf("(");

      if (open < 1 || !token.endsWith(")")) continue;
      const fn = token.slice(0, open).toLowerCase();
      const args = splitTopLevel(token.slice(open + 1, -1).trim(), ",") ?? [];

      if (fn === "translate" || fn === "translate3d") {
        if (args[0] !== undefined) x += resolveCssPixels(args[0], ctxX) ?? 0;

        if (args[1] !== undefined) y += resolveCssPixels(args[1], ctxY) ?? 0;
      } else if (fn === "translatex" && args[0] !== undefined) {
        x += resolveCssPixels(args[0], ctxX) ?? 0;
      } else if (fn === "translatey" && args[0] !== undefined) {
        y += resolveCssPixels(args[0], ctxY) ?? 0;
      }
    }
  }

  return { x: tidyPx(x), y: tidyPx(y) };
}
