import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { locateNodeBinary } from "./system.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

test.skipIf(process.platform === "win32")(
  "finds the real Node behind a version manager's wrapper",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "draftroom-node-"));
    const wrapper = join(directory, "node");

    try {
      // Like a version manager, the wrapper works only while its own settings are present.
      await writeFile(
        wrapper,
        '#!/bin/sh\n[ -n "$REAL_NODE" ] || exit 127\nexec "$REAL_NODE" "$@"\n',
      );
      await chmod(wrapper, 0o755);
      vi.stubEnv("REAL_NODE", process.execPath);
      vi.stubEnv("PATH", directory + ":" + (process.env.PATH ?? ""));

      expect(await locateNodeBinary()).toBe(process.execPath);
    } finally {
      await rm(directory, { recursive: true });
    }
  },
);
