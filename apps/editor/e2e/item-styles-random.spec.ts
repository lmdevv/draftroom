import { expect, test } from "@playwright/test";
import { randomPlacementCases } from "./placement-cases.ts";
import { placementDifferences } from "./placement-fixture.ts";

/** Set other seeds, such as `4,5,6`, to search for more cases. */
const seeds = (process.env["PLACEMENT_SEED"] ?? "1,2,3").split(",").map(Number);

const count = Number(process.env["PLACEMENT_CASES"] ?? 60);

test.describe.configure({ mode: "parallel" });

for (const seed of seeds)
  test(`random rows, columns, wraps, grids and free layers look as in the browser, seed ${String(seed)}`, async ({
    page,
    context,
  }) => {
    const reference = await context.newPage();
    await page.goto("/");

    const cases = randomPlacementCases(seed, count);
    const differences = await placementDifferences(page, reference, cases);
    expect(differences).toEqual([]);
  });
