/** Makes an ID from a name. Everyone who adds a token at the same time must get another one. */
export type FreshId = (name: string) => string;

/**
 * Hand out names that nobody has yet, ignoring case. A taken name gets the next free number. Each
 * name remembers its last number, so many equal names take one step each.
 */
export function nameAllocator(taken: Iterable<string>, separator = " ") {
  const used = new Set<string>();
  const last = new Map<string, number>();

  for (const name of taken) used.add(name.toLowerCase());

  return (preferred: string): string => {
    const key = preferred.toLowerCase();
    let suffix = last.get(key) ?? 1;
    let name = preferred;

    while (used.has(name.toLowerCase())) {
      suffix += 1;
      name = preferred + separator + String(suffix);
    }

    last.set(key, suffix);
    used.add(name.toLowerCase());

    return name;
  };
}
