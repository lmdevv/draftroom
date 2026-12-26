const sentences = [
  "Small boats leave before the light reaches the water.",
  "Someone sweeps the pier while the kettle warms.",
  "Two gulls argue over a crust and neither wins.",
  "By noon the ropes are dry and the market is loud.",
  "A child counts the masts, loses track and starts again.",
  "Fresh paint smells sharp beside the salt.",
  "The ferry turns slowly, as if it had all day.",
  "Lamps come on one by one along the wall.",
  "Every window keeps a different part of the evening.",
  "Rain is expected, but nobody hurries home.",
];

const words = sentences.join(" ").split(" ");

function passage(count: number): string {
  let text = "";

  for (let index = 0; index < count; index += 1)
    text += (index === 0 ? "" : " ") + (words[index % words.length] ?? "");

  return /[.]$/.test(text) ? text : text.replace(/,$/, "") + ".";
}

/** One sentence for text whose box grows with its content. */
export const fillerSentence: string = sentences[0] ?? "";

/** Longest passage tried, which keeps very large boxes responsive. */
const maxWords = 2000;

/**
 * Find the longest placeholder passage that a text box can show.
 *
 * @param fits - Measures one passage. A longer passage never fits when a shorter one does not.
 * @returns At least one word, even when nothing fits.
 */
export function fillerText(fits: (text: string) => boolean): string {
  let low = 1;
  let high = maxWords;

  while (low < high) {
    const middle = Math.ceil((low + high) / 2);

    if (fits(passage(middle))) low = middle;
    else high = middle - 1;
  }

  return passage(low);
}
