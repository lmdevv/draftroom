/** The item after or before `current`, wrapping at both ends. Without a current item, start at an end. */
export function neighbor<Item>(
  items: readonly Item[],
  current: Item | undefined,
  step: 1 | -1,
): Item | undefined {
  const index = current === undefined ? -1 : items.indexOf(current);

  if (index === -1) return items.at(step === 1 ? 0 : -1);

  return items.at((index + step) % items.length);
}
