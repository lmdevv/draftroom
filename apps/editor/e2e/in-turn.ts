/** Do something with one item after another, for steps that a person cannot do at the same time. */
export function inTurn<T>(items: readonly T[], action: (item: T) => Promise<void>): Promise<void> {
  return items.reduce(async (before, item) => {
    await before;
    await action(item);
  }, Promise.resolve());
}
