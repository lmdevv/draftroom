import type { Page } from "@playwright/test";
import { inTurn } from "./in-turn.ts";

type ClickOptions = {
  readonly x: number;
  readonly y: number;
  readonly count: number;
  /** Keep the button down after the last press. */
  readonly hold?: boolean;
};

/**
 * Fast clicks for tests that depend on the time between them. The times are written into the events,
 * so a slow machine sees the same clicks. Each call is far enough from the one before to start anew.
 */
export async function timedClicks(page: Page, pointerType: "mouse" | "pen" = "mouse") {
  const cdp = await page.context().newCDPSession(page);
  let clock = Date.now() / 1000;

  return async ({ x, y, count, hold = false }: ClickOptions) => {
    clock += 5;
    await page.mouse.move(x, y);

    await inTurn(
      Array.from({ length: hold ? count * 2 - 1 : count * 2 }, (_, i) => i),
      async (i) => {
        clock += 0.04;

        await cdp.send("Input.dispatchMouseEvent", {
          type: i % 2 === 0 ? "mousePressed" : "mouseReleased",
          x,
          y,
          button: "left",
          pointerType,
          clickCount: Math.floor(i / 2) + 1,
          timestamp: clock,
        });
      },
    );
  };
}
