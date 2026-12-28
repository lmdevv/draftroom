import { describe, expect, it } from "vitest";
import { cleanLink } from "./clean-link.ts";

const base = "https://shop.example/list/";

describe("cleanLink", () => {
  it.each([
    [
      "https://shop.example/item?id=42&utm_source=news&fbclid=abc#details",
      "https://shop.example/item?id=42#details",
    ],
    ["../item?color=red", "https://shop.example/item?color=red"],
    ["https://ann:pass@shop.example/a", "https://shop.example/a"],
    ["/reset?token=abc&page=2", "https://shop.example/reset?page=2"],
    ["/a?x=Zk39dkLs02mXq81LmPo4Rt", "https://shop.example/a"],
    ["/a#access_token=abc", "https://shop.example/a"],
    ["#details", "#details"],
    ["mailto:help@shop.example?body=x", "mailto:help@shop.example"],
  ])("turns %s into %s", (raw, expected) => {
    expect(cleanLink(raw, base)).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    " java\nscript:x",
    "data:text/html,x",
    "file:///etc/passwd",
    "",
    "/invite/3f9a8b7c6d5e4f3a2b1c",
  ])("drops %s", (raw) => {
    expect(cleanLink(raw, base)).toBeUndefined();
  });
});
