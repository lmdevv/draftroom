import { expect, test } from "@playwright/test";
import { Schema } from "effect";

/**
 * Random and damaged input for every import that reads what others wrote. The numbers name the
 * inputs, so a failure can be repeated. Set DRAFTROOM_FUZZ to a number of inputs for a long run and
 * DRAFTROOM_FUZZ_FROM to its first one.
 */
const count = Number(process.env.DRAFTROOM_FUZZ ?? 160);

const start = Number(process.env.DRAFTROOM_FUZZ_FROM ?? 0);

const parts = count > 400 ? 40 : 4;

const Results = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      seed: Schema.Int,
      kind: Schema.String,
      length: Schema.Int,
      milliseconds: Schema.Int,
      layers: Schema.Int,
      crash: Schema.optionalKey(Schema.String),
      refused: Schema.optionalKey(Schema.String),
    }),
  ),
);

/** An input that takes longer is a freeze, even on a busy computer. */
const longest = 10_000;

test.describe.configure({ mode: "parallel" });

for (let part = 0; part < parts; part += 1) {
  const from = start + Math.floor((count * part) / parts);
  const to = start + Math.floor((count * (part + 1)) / parts);

  test(`imports survive inputs ${String(from)} to ${String(to - 1)}`, async ({ page }) => {
    test.setTimeout(60_000 + (to - from) * 1_000);
    const outside: string[] = [];

    page.on("request", (request) => {
      // Styled HTML fetches its pictures, as a person who pastes it expects. Nothing else may ask.
      if (request.url().includes("evil") && request.resourceType() !== "fetch")
        outside.push(request.resourceType() + " " + request.url());
    });

    await page.route("**/fuzz-page", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><textarea></textarea><output></output><script type="module" src="/e2e/fixtures/fuzz-page.ts"></script>',
      }),
    );
    await page.route("https://evil.invalid/**", (route) => route.abort());
    await page.goto("/fuzz-page");
    await expect(page.locator("output")).toHaveText("ready");
    await page.locator("textarea").fill(JSON.stringify({ from, to }));
    await expect(page.locator("output")).toContainText("[", {
      timeout: 30_000 + (to - from) * 900,
    });

    const results = Schema.decodeUnknownSync(Results)(await page.locator("output").textContent());
    const slowest = results.toSorted((a, b) => b.milliseconds - a.milliseconds).slice(0, 4);
    const taken = results.filter(({ layers }) => layers > 0).length;
    console.log(JSON.stringify({ from, inputs: results.length, taken, slowest }));
    expect(results).toHaveLength(to - from);
    expect(results.filter(({ crash }) => crash !== undefined)).toEqual([]);
    expect(results.filter(({ milliseconds }) => milliseconds > longest)).toEqual([]);
    expect(results.some(({ layers }) => layers > 0)).toBe(true);
    expect(outside).toEqual([]);
  });
}
