import { expect, it } from "vitest";
import { resolveVariables } from "./css-variables.ts";

const withoutVariables = (value: string) => resolveVariables("a:" + value).style.replace(/^a:/, "");

it("keeps the value of a variable and leaves color variables to their reader", () => {
  expect(withoutVariables("var(--radius-md, 8px)")).toBe("8px");
  expect(withoutVariables("var(--radius-md,8px) 0px var(--number-a, 4px) 2px")).toBe(
    "8px 0px 4px 2px",
  );
  expect(withoutVariables("var(--font-brand, \"A (b), 'c'\", system-ui)")).toBe(
    "\"A (b), 'c'\", system-ui",
  );
  expect(withoutVariables("var(--a, var(--b, calc(1px + 2px)))")).toBe("calc(1px + 2px)");
  expect(
    withoutVariables(
      "color-mix(in srgb, var(--color-sea, #22646F) var(--opacity-half, 50%), transparent)",
    ),
  ).toBe("color-mix(in srgb, var(--color-sea, #22646F) 50%, transparent)");
  expect(
    withoutVariables("color-mix(in srgb, #3366CC var(--opacity-half, 50%), transparent)"),
  ).toBe("#3366CC80");
  // Without a value there is nothing to use instead.
  expect(withoutVariables("var(--gap)")).toBe("var(--gap)");
  expect(withoutVariables('url("data:image/svg+xml,var(--a, b)")')).toBe(
    'url("data:image/svg+xml,var(--a, b)")',
  );
});

it("reads long broken values without stalling", () => {
  const start = performance.now();

  for (const part of ["var(--a, ", "var(--a", "(", '"', "var(--a,)"])
    withoutVariables(part.repeat(50_000));

  expect(performance.now() - start).toBeLessThan(2000);
});

it("changes only the declarations of a style that name a variable", () => {
  const style = 'Gap: var(--spacing-near, 6px); background: url("a;b("); color: red;';

  expect(resolveVariables(style)).toEqual({
    style: 'gap:6px; background: url("a;b("); color: red;',
    variables: [["gap", "var(--spacing-near, 6px)"]],
  });
});
