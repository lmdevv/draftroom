/** The result of a CSS calculation. A percentage counts as a length. */
type CssQuantity = {
  readonly kind: "number" | "length";
  readonly value: number;
};

/** Gives an amount with a unit in pixels, or undefined for a unit that the caller refuses. */
export type UnitPixels = (amount: number, unit: string) => number | undefined;

/** `calc()` is one level deep. Every bracket and function inside it adds one. */
const deepest = 5;

const mostArguments = 8;

const amountPattern = /([+-]?(?:\d+(?:\.\d+)?|\.\d+))([a-z]+|%)?/iy;

const functionPattern = /(calc|min|max|clamp)\(/iy;

/** Whether text starts with a CSS math function. */
export function isCssMath(text: string): boolean {
  return /^(?:calc|min|max|clamp)\(/i.test(text);
}

/**
 * Work out `calc()`, `min()`, `max()` and `clamp()` by the rules of CSS: both sides of a sum have
 * the same type, a product has at most one length, a divisor is a number, and spaces surround a
 * plus or a minus. Anything else gives undefined.
 */
export function parseCssMath(text: string, unitPixels: UnitPixels): CssQuantity | undefined {
  let pos = 0;

  const skipSpaces = () => {
    while (text[pos] === " " || text[pos] === "\t") pos += 1;
  };

  function called(name: string, depth: number): CssQuantity | undefined {
    const args: CssQuantity[] = [];

    for (;;) {
      const arg = sum(depth + 1);

      if (arg === undefined) return undefined;
      args.push(arg);
      skipSpaces();

      if (text[pos] !== ",") break;
      pos += 1;
    }

    if (text[pos] !== ")") return undefined;
    pos += 1;
    const [first, second, third] = args;

    if (first === undefined || args.some(({ kind }) => kind !== first.kind)) return undefined;
    const values = args.map(({ value }) => value);

    if (name === "calc") return args.length === 1 ? first : undefined;

    if (name === "clamp")
      return second === undefined || third === undefined || args.length !== 3
        ? undefined
        : { ...first, value: Math.max(first.value, Math.min(second.value, third.value)) };

    if (args.length > mostArguments) return undefined;

    return { ...first, value: name === "min" ? Math.min(...values) : Math.max(...values) };
  }

  function operand(depth: number): CssQuantity | undefined {
    if (depth > deepest) return undefined;
    skipSpaces();
    functionPattern.lastIndex = pos;
    const fn = functionPattern.exec(text);

    if (fn?.[1] !== undefined) {
      pos = functionPattern.lastIndex;

      return called(fn[1].toLowerCase(), depth);
    }

    if (text[pos] === "(") {
      pos += 1;
      const inner = sum(depth + 1);
      skipSpaces();

      if (inner === undefined || text[pos] !== ")") return undefined;
      pos += 1;

      return inner;
    }

    amountPattern.lastIndex = pos;
    const amount = amountPattern.exec(text);

    if (amount?.[1] === undefined) return undefined;
    pos = amountPattern.lastIndex;
    const count = Number.parseFloat(amount[1]);

    if (amount[2] === undefined) return { kind: "number", value: count };
    const value = unitPixels(count, amount[2].toLowerCase());

    return value === undefined ? undefined : { kind: "length", value };
  }

  function product(depth: number): CssQuantity | undefined {
    const first = operand(depth);

    if (first === undefined) return undefined;
    let { kind, value } = first;

    for (;;) {
      const sign = /^\s*([*/])/.exec(text.slice(pos));

      // The spaces stay, because a sum needs them around its sign.
      if (sign === null) return { kind, value };
      pos += sign[0].length;
      const right = operand(depth);

      if (right === undefined) return undefined;

      if (sign[1] === "/") {
        if (right.kind === "length" || right.value === 0) return undefined;
        value /= right.value;
      } else {
        if (kind === "length" && right.kind === "length") return undefined;

        if (right.kind === "length") kind = "length";
        value *= right.value;
      }
    }
  }

  function sum(depth: number): CssQuantity | undefined {
    const first = product(depth);

    if (first === undefined) return undefined;
    const { kind } = first;
    let { value } = first;

    for (;;) {
      const rest = text.slice(pos);
      const sign = /^\s*([+-])/.exec(rest)?.[1];

      if (sign === undefined) return { kind, value };
      const spaced = /^\s+[+-]\s+/.exec(rest);

      if (spaced === null) return undefined;
      pos += spaced[0].length;
      const right = product(depth);

      if (right?.kind !== kind) return undefined;
      value += sign === "+" ? right.value : -right.value;
    }
  }

  const result = isCssMath(text) ? operand(0) : undefined;

  return result === undefined || pos !== text.length || !Number.isFinite(result.value)
    ? undefined
    : result;
}
