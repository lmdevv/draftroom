import { expect, test } from "vitest";
import { importWrappedImage } from "./import-code-fills.ts";

test("an image address with a broken escape is not a copied image", () => {
  const css =
    'url("data:image/svg+xml,%3Csvg%20%ZZdata:image/png;base64,AAAA%22%2F%3E%3C%2Fsvg%3E")';

  expect(importWrappedImage(css, "cover")).toBeUndefined();
});
