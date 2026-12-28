import { describe, expect, it } from "vitest";
import { cleanLink, isDrawnFrom } from "./clean-link.ts";
import { repeatedText } from "./repeated-text.ts";

const base = "https://shop.example/list/";

const isTyped = (text: string) => /my illness/i.test(text.replaceAll("+", " "));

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
    ["/?t=Xk29fLq8aZ1&page=2", "https://shop.example/?page=2"],
    ["/?c=483920", "https://shop.example/"],
    ["/?p=2&q=my+illness", "https://shop.example/?p=2"],
    ["/#/join/Xk29fLq8", "https://shop.example/"],
    ["/phones/iPhone15Pro/b2b", "https://shop.example/phones/iPhone15Pro/b2b"],
    ["/docs/code/examples", "https://shop.example/docs/code/examples"],
    ["/keys/features", "https://shop.example/keys/features"],
    [
      "/a/2024/12/28/a-long-title-of-a-post",
      "https://shop.example/a/2024/12/28/a-long-title-of-a-post",
    ],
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
    "/reset/Xk29fLq8aZ1p",
    "/reset/plainword",
    "/s/AIzaSyD-9tSrke72PouQMnMX",
    "/code/483920",
    "https://hooks.chat.example/T02AB/B7CD/x9Kq",
    "/account/verify/99",
    "#/reset/abc",
  ])("drops %s", (raw) => {
    expect(cleanLink(raw, base)).toBeUndefined();
  });

  it("drops the parts that repeat a text of a field", () => {
    expect(cleanLink("/list?topic=My+illness&page=2", base, isTyped)).toBe(
      "https://shop.example/list?page=2",
    );

    for (const address of ["/tags/my%20illness", "mailto:my%20illness@a.test", "#my illness"])
      expect(cleanLink(address, base, isTyped)).toBeUndefined();
  });
});

describe("isDrawnFrom", () => {
  const typed = repeatedText({ texts: ["Vexmorph Quilt"], more: false });

  it.each([
    ["a part in a parameter", "https://site.test/initials?name=Vexmorph", true],
    ["the whole text in a path", "https://site.test/avatar/vexmorph-quilt.png", true],
    ["an encoded text", "https://site.test/a?t=Vexmorph%20Quilt", true],
    ["a part behind the hash", "https://site.test/a.svg#quilt", true],
    ["a single word in the name of a file", "https://site.test/photos/quilt.jpg", false],
    ["another text", "https://site.test/initials?name=Ann", false],
    ["a picture without an address", "data:image/svg+xml,Vexmorph%20Quilt", false],
  ])("finds %s", (_, address, drawn) => {
    expect(isDrawnFrom(address, typed)).toBe(drawn);
  });
});
