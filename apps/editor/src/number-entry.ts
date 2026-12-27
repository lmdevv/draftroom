/** How one field reads and limits what is typed into it. */
export type NumberEntry = {
  /** Value that "50%" and "+10" start from. Leave it out when the selected layers differ. */
  readonly current?: number | undefined;
  /** The field itself holds a percentage, so "50%" is 50. */
  readonly percentage?: boolean;
  /** Unit that may follow the number, such as `px` or `deg`. */
  readonly unit?: "px" | "deg";
  readonly min?: number;
  readonly max?: number;
  readonly decimals?: number;
};

const token = /\s*(?:(\d+\.?\d*|\.\d+)\s*(%|px|deg|°)?|([-+*/()]))/giy;

type Token = { readonly number: number } | { readonly symbol: string };

function readTokens(text: string, entry: NumberEntry): readonly Token[] | undefined {
  const tokens: Token[] = [];
  const end = text.trimEnd().length;
  token.lastIndex = 0;

  while (token.lastIndex < end) {
    const match = token.exec(text);

    if (match === null) return undefined;
    const [, digits, suffix, symbol] = match;

    if (symbol !== undefined) {
      tokens.push({ symbol });
      continue;
    }

    const number = Number(digits);
    const unit = suffix === "°" ? "deg" : suffix?.toLowerCase();

    if (unit === "%" && entry.percentage !== true) {
      if (entry.current === undefined) return undefined;
      tokens.push({ number: (number / 100) * entry.current });
    } else if (unit === undefined || unit === "%" || unit === entry.unit) tokens.push({ number });
    else return undefined;
  }

  return tokens;
}

/** Parentheses and signs nested deeper than this are refused, so pasted text cannot exhaust the stack. */
const maxDepth = 32;

/** Work out `+ - * / ( )` with the usual precedence. NaN means the tokens make no sense. */
function calculate(tokens: readonly Token[]): number {
  let position = 0;

  function take(...symbols: readonly string[]): string | undefined {
    const next = tokens[position];

    if (next === undefined || !("symbol" in next) || !symbols.includes(next.symbol))
      return undefined;
    position += 1;

    return next.symbol;
  }

  function sum(depth: number): number {
    let total = product(depth);

    for (let sign = take("+", "-"); sign !== undefined; sign = take("+", "-"))
      total += product(depth) * (sign === "+" ? 1 : -1);

    return total;
  }

  function product(depth: number): number {
    let total = operand(depth);

    for (let sign = take("*", "/"); sign !== undefined; sign = take("*", "/")) {
      const next = operand(depth);
      total = sign === "*" ? total * next : total / next;
    }

    return total;
  }

  function operand(depth: number): number {
    if (depth > maxDepth) return Number.NaN;
    const sign = take("-", "+");

    if (sign !== undefined) return operand(depth + 1) * (sign === "-" ? -1 : 1);

    if (take("(") !== undefined) {
      const inner = sum(depth + 1);

      return take(")") === undefined ? Number.NaN : inner;
    }

    const next = tokens[position];

    if (next === undefined || !("number" in next)) return Number.NaN;
    position += 1;

    return next.number;
  }

  const total = sum(0);

  // Every token has to be used, so "2 3" is refused instead of read as 2.
  return position === tokens.length ? total : Number.NaN;
}

/** Keep a value inside the field's limits and at the precision the field shows. */
export function limitNumber(value: number, entry: NumberEntry): number {
  const scale = 10 ** (entry.decimals ?? 2);
  const rounded = Math.round(value * scale) / scale;

  // Adding zero turns -0 into 0.
  return Math.min(entry.max ?? Infinity, Math.max(entry.min ?? -Infinity, rounded)) + 0;
}

/** Read what was typed in a number field. Undefined means the field should show its old value. */
export function readNumber(text: string, entry: NumberEntry = {}): number | undefined {
  if (text.length > 256) return undefined;
  const tokens = readTokens(text, entry);

  const [first] = tokens ?? [];

  if (tokens === undefined || first === undefined) return undefined;

  // "+10", "*2" and "/2" change the current value. "-10" is a plain negative number.
  const relative = "symbol" in first && ["+", "*", "/"].includes(first.symbol);

  if (relative && entry.current === undefined) return undefined;

  const result = calculate(
    relative && entry.current !== undefined ? [{ number: entry.current }, ...tokens] : tokens,
  );

  return Number.isFinite(result) ? limitNumber(result, entry) : undefined;
}

/** Rotation wraps, so 370 is 10 and -45 is 315. */
export function wrapDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

/** Value shown in a W or H field: either fixed pixels or a relative percentage of the parent. */
export type SizeFieldValue =
  | { readonly kind: "fixed"; readonly value: number }
  | { readonly kind: "relative"; readonly percent: number };

/**
 * Parse a width or height field entry into either a fixed pixel length or a relative percentage.
 *
 * Any `%` switches to relative percentage mode (clamped at 0%). Plain numbers and `px` values
 * switch to fixed pixels (clamped at 1 px). Leading `+`, `*`, or `/` keeps the current mode.
 */
export function readSizeInput(
  text: string,
  current: SizeFieldValue | undefined,
): SizeFieldValue | undefined {
  const trimmed = text.trim();

  if (trimmed === "" || trimmed.length > 256) return undefined;

  if (trimmed.includes("%")) {
    if (/(?:px|deg|°)/i.test(trimmed)) return undefined;
    const normalized = trimmed.replace(/\)\s*%/g, ")");

    const percent = readNumber(normalized, {
      percentage: true,
      current: current?.kind === "relative" ? current.percent : undefined,
      min: 0,
      decimals: 2,
    });

    return percent === undefined ? undefined : { kind: "relative", percent };
  }

  const startsRelativeOp = /^[+*/]/.test(trimmed);

  if (startsRelativeOp && current?.kind === "relative" && !/px/i.test(trimmed)) {
    const percent = readNumber(trimmed, {
      current: current.percent,
      min: 0,
      decimals: 2,
    });

    return percent === undefined ? undefined : { kind: "relative", percent };
  }

  const value = readNumber(trimmed, {
    unit: "px",
    current: current?.kind === "fixed" ? current.value : undefined,
    min: 1,
    decimals: 2,
  });

  return value === undefined ? undefined : { kind: "fixed", value };
}
