/** Names a text layer after its first words, on one line. */
export function nameFromText(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  const letters = Array.from(line);

  if (letters.length === 0) return "Text";

  return letters.length > 20 ? letters.slice(0, 20).join("") + "…" : line;
}
