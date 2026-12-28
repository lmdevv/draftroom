import { assert, describe, it } from "@effect/vitest";
import { randomFileName } from "./file-names.ts";

describe("randomFileName", () => {
  it("returns two plain words in sentence case and never Untitled", () => {
    for (let index = 0; index < 40; index += 1) {
      const name = randomFileName();
      assert.match(name, /^[A-Z][a-z]+ [a-z]+$/);
      assert.notStrictEqual(name, "Untitled");
    }
  });

  it("handles boundary and out-of-range random samples safely", () => {
    assert.match(
      randomFileName(() => 0),
      /^[A-Z][a-z]+ [a-z]+$/,
    );
    assert.match(
      randomFileName(() => 0.999999999),
      /^[A-Z][a-z]+ [a-z]+$/,
    );
    assert.match(
      randomFileName(() => 1.5),
      /^[A-Z][a-z]+ [a-z]+$/,
    );
    assert.match(
      randomFileName(() => -1),
      /^[A-Z][a-z]+ [a-z]+$/,
    );
    assert.match(
      randomFileName(() => Number.NaN),
      /^[A-Z][a-z]+ [a-z]+$/,
    );
  });

  it("produces varied names across samples", () => {
    const seen = new Set<string>();

    for (let step = 0; step < 25; step += 1) {
      let call = 0;

      const name = randomFileName(() => {
        call += 1;

        return ((step * 7 + call * 13) % 47) / 47;
      });

      seen.add(name);
    }

    assert.isAbove(seen.size, 15);
  });
});
