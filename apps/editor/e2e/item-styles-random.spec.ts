import { expect, test } from "@playwright/test";
import { randomPlacementCases } from "./placement-cases.ts";
import { placementDifferences } from "./placement-fixture.ts";

/** Set another seed to search for more cases. */
const seed = Number(process.env["PLACEMENT_SEED"] ?? 1);

const count = Number(process.env["PLACEMENT_CASES"] ?? 150);

test("random rows, columns, wraps, grids and free layers land where the browser puts them", async ({
  page,
  context,
}) => {
  const reference = await context.newPage();
  await page.goto("/");

  const cases = randomPlacementCases(seed, count);
  const differences = await placementDifferences(page, reference, cases);
  expect(differences).toEqual([]);
});
