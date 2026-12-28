import { expect, test } from "@playwright/test";
import { placementDifferences, type PlacementCase } from "./placement-fixture.ts";

const red = "background:#ef4444";

const blue = "background:#3b82f6";

/** Every group is one import. Its cases come from a finding about placement styles. */
const groups = {
  "a transform keeps the order of its functions": [
    "translate(30px,0) rotate(90deg)",
    "translate(-50%,-50%) rotate(45deg)",
    "translateX(30px) scaleX(-1)",
    "rotate(90deg) translate(30px,0)",
    "rotate(30deg) translate(20px,10px) rotate(15deg)",
    "scaleX(-1) translate(25%,10px) rotate(20deg)",
    "translate(10px,5px) rotate(90deg) translate(20%,4px)",
  ].flatMap((transform, index) =>
    [
      `<div layer-name="t${String(index)} free" style="position:absolute;left:80px;top:90px;width:100px;height:50px;transform:${transform};${red}"></div>`,
      `<div layer-name="t${String(index)} row" style="display:flex;width:300px;height:160px;padding:50px"><div layer-name="t${String(index)} item" style="flex-shrink:0;width:100px;height:50px;translate:4px 6px;transform:${transform};${blue}"></div></div>`,
    ].map((html, place) => ({ name: `t${String(index)}${String(place)}`, html })),
  ),
  "a later margin replaces an earlier one": [
    "margin:20px;margin-left:0",
    "margin:0 0 0 20px",
    "margin:10px 20px;margin-block:0",
    "margin-inline:24px;margin-left:0",
    "margin-left:12px;margin-inline-start:30px",
    "margin:1em;margin-top:0;margin-right:0",
  ].map((margin, index) => ({
    name: `m${String(index)}`,
    html: `<div layer-name="m${String(index)} row" style="display:flex;width:300px;height:120px"><div layer-name="m${String(index)} a" style="flex-shrink:0;width:60px;height:40px;${margin};${red}"></div><div layer-name="m${String(index)} b" style="flex-shrink:0;width:40px;height:40px;${blue}"></div></div>`,
  })),
  "lengths use the inherited font, the line height and every unit": [
    "margin-left:2em",
    "margin-top:1lh",
    "margin-left:12pt",
    "margin-left:1cm",
    "margin-left:5vi",
    "margin-left:4vw;margin-top:3vh",
    "margin-left:calc(5% + 1em)",
    "min-width:6em",
    "flex-basis:5em",
    "translate:1em 5mm",
    "transform:translate(2em, 50%)",
  ].map((style, index) => ({
    name: `u${String(index)}`,
    html: `<div layer-name="u${String(index)} row" style="display:flex;width:400px;height:160px;font-size:24px;line-height:40px"><div layer-name="u${String(index)} a" style="flex-shrink:0;width:60px;height:40px;${style};${red}"></div><div layer-name="u${String(index)} b" style="flex-shrink:0;width:40px;height:40px;${blue}"></div></div>`,
  })),
  "a shrinking stack stops at its content": [
    {
      name: "s0",
      html: `<div layer-name="s0 row" style="display:flex;width:200px;height:80px"><div layer-name="s0 a" style="display:flex;width:300px;flex-shrink:1;height:40px;${red}"><div layer-name="s0 aa" style="flex-shrink:0;width:175px;height:20px;${blue}"></div></div><div layer-name="s0 b" style="flex-shrink:1;width:200px;height:40px;${blue}"></div></div>`,
    },
    {
      name: "s1",
      html: `<div layer-name="s1 column" style="display:flex;flex-direction:column;width:120px;height:120px"><div layer-name="s1 a" style="display:flex;flex-direction:column;width:100px;height:200px;flex-shrink:1;${red}"><div layer-name="s1 aa" style="flex-shrink:0;width:60px;height:90px;${blue}"></div></div><div layer-name="s1 b" style="flex-shrink:1;width:60px;height:160px;${blue}"></div></div>`,
    },
    {
      name: "s2",
      html: `<div layer-name="s2 row" style="display:flex;width:200px;height:80px"><div layer-name="s2 a" style="display:flex;overflow:hidden;width:300px;flex-shrink:1;height:40px;${red}"><div layer-name="s2 aa" style="flex-shrink:0;width:175px;height:20px;${blue}"></div></div><div layer-name="s2 b" style="flex-shrink:1;width:200px;height:40px;${blue}"></div></div>`,
    },
  ],
  "a block ignores flex styles and collapses margins": [
    {
      name: "b0",
      html: `<div layer-name="b0 block" style="width:200px"><div layer-name="b0 a" style="width:80px;height:50px;margin:20px 0;${red}"></div><div layer-name="b0 b" style="width:80px;height:50px;margin:20px 0;${blue}"></div></div>`,
    },
    {
      name: "b1",
      html: `<div layer-name="b1 block" style="width:200px;padding:10px;background:#eeeeee"><div layer-name="b1 a" style="width:80px;height:50px;margin:20px 0 30px;${red}"></div><div layer-name="b1 b" style="width:80px;height:50px;margin:-10px 0 12px;${blue}"></div></div>`,
    },
    {
      name: "b2",
      html: `<div layer-name="b2 block" style="width:200px;padding:4px"><div layer-name="b2 in" style="width:160px"><div layer-name="b2 a" style="width:80px;height:30px;margin:12px 0 18px;${red}"></div></div><div layer-name="b2 b" style="width:80px;height:30px;margin-top:6px;${blue}"></div></div>`,
    },
    {
      name: "b3",
      html: `<div layer-name="b3 block" style="width:200px;height:200px;padding:4px"><div layer-name="b3 a" style="width:80px;height:30px;align-self:flex-end;order:2;flex-grow:1;flex-shrink:1;flex-basis:90px;margin:auto;${red}"></div><div layer-name="b3 b" style="width:80px;height:30px;justify-self:end;margin-left:auto;${blue}"></div></div>`,
    },
    {
      name: "b4",
      html: `<div layer-name="b4 row" style="display:flex;width:300px;height:200px"><div layer-name="b4 block" style="width:200px;height:150px;flex-shrink:0;background:#eeeeee"><div layer-name="b4 a" style="width:80px;height:30px;margin:15px 0;${red}"></div></div></div>`,
    },
  ],
  "an aspect ratio holds in a grid cell": [
    "width:100px",
    "height:40px",
    "",
    "align-self:stretch",
    "justify-self:start;height:40px",
    "width:100px;align-self:stretch",
  ].map((style, index) => ({
    name: `g${String(index)}`,
    html: `<div layer-name="g${String(index)} grid" style="display:grid;grid-template-columns:140px 140px;grid-auto-rows:80px;width:300px;height:180px"><div layer-name="g${String(index)} a" style="aspect-ratio:2 / 1;${style};${red}"></div><div layer-name="g${String(index)} b" style="${blue}"></div></div>`,
  })),
  "a grid item with its own alignment keeps the size of its content": [
    "align-self:center",
    "align-self:end",
    "justify-self:center",
    "justify-self:end;align-self:start",
    "align-self:stretch;justify-self:start",
  ].map((style, index) => ({
    name: `h${String(index)}`,
    html: `<div layer-name="h${String(index)} grid" style="display:grid;grid-template-columns:140px 140px;grid-auto-rows:80px;width:300px;height:180px"><div layer-name="h${String(index)} a" style="display:flex;padding:5px;${style};${red}"><div layer-name="h${String(index)} aa" style="flex-shrink:0;width:60px;height:30px;${blue}"></div></div><div layer-name="h${String(index)} b" style="${blue}"></div></div>`,
  })),
} satisfies Readonly<Record<string, readonly PlacementCase[]>>;

test.describe("placement styles land where the browser puts them", () => {
  for (const [title, cases] of Object.entries(groups)) {
    test(title, async ({ page, context }) => {
      await page.goto("/");
      const reference = await context.newPage();
      await page.bringToFront();

      expect(await placementDifferences(page, reference, cases)).toEqual([]);
    });
  }
});
