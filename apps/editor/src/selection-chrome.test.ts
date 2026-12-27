import { describe, expect, it } from "vitest";
import { createSelectionChrome } from "./selection-chrome.ts";

function fakeClock() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let now = 0;

  return {
    clock: {
      schedule: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.set(id, { fn, at: now + ms });

        return () => {
          timers.delete(id);
        };
      },
    },
    advance: (ms: number) => {
      now += ms;

      for (const [id, entry] of timers.entries()) {
        if (entry.at <= now) {
          timers.delete(id);
          entry.fn();
        }
      }
    },
  };
}

describe("selectionChrome", () => {
  it("hides temporarily and returns after the timeout", () => {
    const { clock, advance } = fakeClock();
    const chrome = createSelectionChrome(clock, 650);
    let changes = 0;

    const unsubscribe = chrome.subscribe(() => {
      changes += 1;
    });

    expect(chrome.hidden()).toBe(false);
    chrome.hideTemporarily();
    expect(chrome.hidden()).toBe(true);
    expect(changes).toBe(1);

    advance(400);
    expect(chrome.hidden()).toBe(true);

    // A repeated key extends the hide window without emitting extra changes.
    chrome.hideTemporarily();
    expect(changes).toBe(1);

    advance(400);
    expect(chrome.hidden()).toBe(true);

    advance(250);
    expect(chrome.hidden()).toBe(false);
    expect(changes).toBe(2);
    unsubscribe();
  });

  it("reveals immediately on real pointer movement but ignores stationary events", () => {
    const { clock } = fakeClock();
    const chrome = createSelectionChrome(clock, 650);

    chrome.revealOnPointerMove(100, 100);
    chrome.hideTemporarily();
    expect(chrome.hidden()).toBe(true);

    chrome.revealOnPointerMove(100, 100);
    expect(chrome.hidden()).toBe(true);

    chrome.revealOnPointerMove(104, 100);
    expect(chrome.hidden()).toBe(false);
  });

  it("stays hidden across pointer movement while held for Selection colors", () => {
    const { clock } = fakeClock();
    const chrome = createSelectionChrome(clock, 650);

    chrome.hold("selection-colors");
    expect(chrome.hidden()).toBe(true);

    chrome.revealOnPointerMove(250, 300);
    expect(chrome.hidden()).toBe(true);

    chrome.release("selection-colors");
    expect(chrome.hidden()).toBe(false);
  });
});
