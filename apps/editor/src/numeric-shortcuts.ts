type Key = Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey">;

function asciiDigit(value: string): number | undefined {
  if (value.length !== 1) return undefined;
  const digit = value.charCodeAt(0) - 48;

  return digit >= 0 && digit <= 9 ? digit : undefined;
}

function numericDigit(event: Key): number | undefined {
  if (event.code.startsWith("Digit")) return asciiDigit(event.code.slice(5));

  if (event.code.startsWith("Numpad")) {
    const digit = asciiDigit(event.code.slice(6));

    if (digit === undefined) return undefined;

    // Shifted numpad keys may report navigation names (End, ArrowDown) when NumLock is inverted.
    if (event.shiftKey) return digit;

    return asciiDigit(event.key) === digit ? digit : undefined;
  }

  if (event.code === "" || event.code === "Unidentified") return asciiDigit(event.key);

  return undefined;
}

/** Match numeric opacity and zoom shortcuts across keyboard layouts and numpads. */
export function numericShortcut(
  event: Key,
  zoomKeys = false,
):
  | { readonly kind: "opacity"; readonly digit: number }
  | { readonly kind: "zoom"; readonly target: "page" | "selection" | "actual" }
  | undefined {
  if (event.altKey) return undefined;
  const digit = numericDigit(event);

  if (digit === undefined) return undefined;
  const command = event.ctrlKey || event.metaKey;

  if (command) {
    if (!event.shiftKey && digit === 0) return { kind: "zoom", target: "actual" };

    return undefined;
  }

  if (event.shiftKey || zoomKeys) {
    if (digit === 0) return { kind: "zoom", target: "actual" };

    if (digit === 1) return { kind: "zoom", target: "page" };

    if (digit === 2) return { kind: "zoom", target: "selection" };

    return undefined;
  }

  return { kind: "opacity", digit };
}

/** Convert a trusted opacity digit or tens-and-ones pair into a normalized 0..1 opacity value. */
export function opacityValue(digit: number, tens: number | undefined): number {
  if (tens === undefined) return digit === 0 ? 1 : digit / 10;

  return (tens * 10 + digit) / 100;
}
