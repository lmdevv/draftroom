import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { readTailwindClasses } from "./code-tailwind.ts";
import {
  tailwindColors,
  tailwindContainers,
  tailwindLeadings,
  tailwindRadii,
  tailwindTextSizes,
  tailwindTrackings,
  tailwindWeights,
} from "./tailwind-theme.ts";

/** The theme that the installed Tailwind has, by variable name. */
const real = new Map(
  Array.from(
    readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8").matchAll(
      /^\s*(--[\w-]+):\s*([^;]+);/gm,
    ),
    ([, name = "", value = ""]) => [name, value.replace(/\s+/g, " ")] as const,
  ),
);

const named = (prefix: string) =>
  Array.from(real).flatMap(([name, value]) =>
    name.startsWith(prefix) && !name.slice(2).includes("--")
      ? [[name.slice(prefix.length), value] as const]
      : [],
  );

const pixels = (value: string) => Number.parseFloat(value) * 16;

const sorted = <A>(entries: Iterable<readonly [string, A]>) =>
  Array.from(entries).toSorted(([one], [two]) => one.localeCompare(two));

const css = (classes: string) => Object.fromEntries(readTailwindClasses(classes).css);

/** Every length with its unit, and a blur and a spread where Tailwind leaves them out. */
const fullShadow = (value: string) =>
  value.replace(/\b0(?= |$)(?![^(]*\))/g, "0px").replace("0px 1px rgb", "0px 1px 0px 0px rgb");

it("has the default theme of Tailwind", () => {
  const colors = named("--color-").map(([name, value]) => {
    const channels = value.replace(/([\d.]+)%/, (_, percent: string) =>
      String(Number((Number(percent) / 100).toFixed(6))),
    );

    return [name, { "#000": "#000000", "#fff": "#FFFFFF" }[value] ?? channels] as const;
  });

  expect(colors.length).toBeGreaterThan(240);
  expect(sorted(tailwindColors)).toEqual(sorted(colors));

  const lengths = (prefix: string) =>
    sorted(named(prefix).map(([name, value]) => [name, pixels(value)] as const));

  expect(sorted(tailwindRadii)).toEqual(lengths("--radius-"));
  expect(sorted(tailwindContainers)).toEqual(lengths("--container-"));
  expect(
    sorted(Array.from(tailwindTextSizes, ([name, { size }]) => [name, size] as const)),
  ).toEqual(lengths("--text-").filter(([name]) => !name.startsWith("shadow")));

  const numbers = (prefix: string, times: number) =>
    sorted(named(prefix).map(([name, value]) => [name, Number.parseFloat(value) * times] as const));

  expect(sorted(tailwindWeights)).toEqual(numbers("--font-weight-", 1));
  expect(sorted(tailwindLeadings)).toEqual(numbers("--leading-", 100));
  expect(sorted(tailwindTrackings)).toEqual(numbers("--tracking-", 100));

  for (const [name, value] of named("--shadow-"))
    expect(css("shadow-" + name)["box-shadow"], name).toBe(fullShadow(value));
});

it("reads the named utilities of a usual Tailwind card", () => {
  expect(css("bg-blue-600 text-gray-500/80 border-white/50 decoration-red-500/[0.35]")).toEqual({
    "background-color": "oklch(0.546 0.245 262.881)",
    color: "oklch(0.551 0.027 264.364 / 0.8)",
    "border-top-color": "rgb(255 255 255 / 0.5)",
    "border-right-color": "rgb(255 255 255 / 0.5)",
    "border-bottom-color": "rgb(255 255 255 / 0.5)",
    "border-left-color": "rgb(255 255 255 / 0.5)",
    "text-decoration-color": "oklch(0.637 0.237 25.331 / 0.35)",
  });
  expect(css("bg-[#1d4ed8]/25 text-current fill-black stroke-2 stroke-sky-500")).toEqual({
    "background-color": "rgb(29 78 216 / 0.25)",
    color: "currentcolor",
    fill: "#000000",
    "stroke-width": "2",
    stroke: "oklch(0.685 0.169 237.323)",
  });
  expect(css("rounded rounded-t-none rounded-bl-3xl")).toEqual({
    "border-radius": "4px",
    "border-top-left-radius": "0px",
    "border-top-right-radius": "0px",
    "border-bottom-left-radius": "24px",
  });
  expect(css("shadow shadow-red-500/50")["box-shadow"]).toBe(
    "0px 1px 3px 0px oklch(0.637 0.237 25.331 / 0.5), 0px 1px 2px -1px oklch(0.637 0.237 25.331 / 0.5)",
  );
  expect(css("shadow-none")).toEqual({ "box-shadow": "none" });
  expect(css("font-mono")["font-family"]).toContain("monospace");
  expect(css("max-w-md leading-relaxed text-sm tracking-tight font-bold")).toEqual({
    "max-width": "448px",
    "line-height": "1.625",
    "font-size": "14px",
    "letter-spacing": "-0.025em",
    "font-weight": "700",
  });
});

it("names the utilities that it does not know", () => {
  const { css: none, ignored } = readTailwindClasses(
    "bg-brand-500 bg-blue-600/150 text-blue-55 shadow-card rounded-card hover:bg-red-500 font-display max-w-page",
  );

  expect(none.size).toBe(0);
  expect(ignored).toHaveLength(8);
});
