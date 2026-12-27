import { describe, expect, it } from "vitest";
import { createLinkQueue, createRecentRefusals, MAX_WAITING_LINKS } from "./link-queue.ts";

function gate() {
  const { promise: opened, resolve } = Promise.withResolvers<void>();

  return { open: () => resolve(), opened };
}

describe("desktop link queue", () => {
  it("keeps opening links after one fails", async () => {
    const opened: string[] = [];
    let failures = 0;

    const queue = createLinkQueue({
      open: ({ url }) => {
        if (url === "broken") return Promise.reject(new Error("ERR_FAILED"));
        opened.push(url);

        return Promise.resolve("done");
      },
      reportFailed: () => {
        failures += 1;

        return Promise.reject(new Error("No window to show this in"));
      },
      reportIgnored: () => Promise.resolve(),
    });

    await queue.enqueue(["first", "broken", "second"], false);
    await queue.enqueue(["third"], false);

    expect(opened).toEqual(["first", "second", "third"]);
    expect(failures).toBe(1);
  });

  it("merges a link sent again while it waits or is being opened", async () => {
    const hold = gate();
    const opened: string[] = [];

    const queue = createLinkQueue({
      open: async ({ url }) => {
        opened.push(url);
        await hold.opened;

        return "done";
      },
      reportFailed: () => Promise.resolve(),
      reportIgnored: () => Promise.resolve(),
    });

    const done = Promise.all(
      Array.from({ length: 20 }, () => queue.enqueue(["same", "other"], false)),
    );

    hold.open();
    await done;
    expect(opened).toEqual(["same", "other"]);

    // A later click on the same link opens it again.
    await queue.enqueue(["same"], false);
    expect(opened).toEqual(["same", "other", "same"]);
  });

  it("ignores links beyond the limit and says so once", async () => {
    const hold = gate();
    const opened: string[] = [];
    let messages = 0;

    const queue = createLinkQueue({
      open: async ({ url }) => {
        opened.push(url);
        await hold.opened;

        return url === "link 1" ? "full" : "done";
      },
      reportFailed: () => Promise.resolve(),
      reportIgnored: () => {
        messages += 1;

        return Promise.resolve();
      },
    });

    const done = queue.enqueue(["link 0"], false);

    for (let index = 1; index < 20; index += 1)
      void queue.enqueue(["link " + String(index)], false);
    hold.open();
    await done;

    expect(opened).toHaveLength(1 + MAX_WAITING_LINKS);
    expect(messages).toBe(1);
  });

  it("replaces a blank tab only with the first link", async () => {
    const opened: (readonly [string, boolean])[] = [];

    const queue = createLinkQueue({
      open: ({ url, replaceBlankTab }) => {
        opened.push([url, replaceBlankTab]);

        return Promise.resolve("done");
      },
      reportFailed: () => Promise.resolve(),
      reportIgnored: () => Promise.resolve(),
    });

    await queue.enqueue(["first", "second"], true);
    expect(opened).toEqual([
      ["first", true],
      ["second", false],
    ]);
  });
});

describe("recently refused servers", () => {
  it("remembers a refusal for a few seconds only", () => {
    let now = 1_000;
    const refusals = createRecentRefusals(() => now);
    refusals.add("https://collab.example.test");
    now += 4_000;
    expect(refusals.has("https://collab.example.test")).toBe(true);
    expect(refusals.has("https://other.example.test")).toBe(false);

    // Repeating the link does not extend the refusal.
    now += 1_500;
    expect(refusals.has("https://collab.example.test")).toBe(false);
  });
});
