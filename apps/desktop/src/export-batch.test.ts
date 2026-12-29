import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { nextExportPath, startExportBatch } from "./export-batch.ts";

it("gives every file of a batch its own path and never replaces one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "draftroom-export-"));

  try {
    await writeFile(join(folder, "Hero@2x.png"), "mine");
    const batch = startExportBatch(folder);
    expect(nextExportPath(batch, "Hero@2x.png")).toBe(join(folder, "Hero@2x (2).png"));
    expect(nextExportPath(batch, "Hero.svg")).toBe(join(folder, "Hero.svg"));
    // The first file may not be on disk yet, and macOS and Windows ignore case.
    expect(nextExportPath(batch, "hero.svg")).toBe(join(folder, "hero (2).svg"));
    expect(batch.saved).toBe(3);
  } finally {
    await rm(folder, { recursive: true });
  }
});
