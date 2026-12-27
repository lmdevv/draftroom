import type { Page } from "@playwright/test";

// The canvas counts at most this much zoom from one wheel event.
const largestStep = Math.exp(30 * 0.0156883);

function wheelSteps(factor: number) {
  const steps = Math.max(1, Math.ceil(Math.abs(Math.log(factor) / Math.log(largestStep)) - 1e-9));

  return { steps, deltaY: -Math.log(factor) / steps / (0.275 * 0.0156883) };
}

/** The zoom buttons and keys double or halve. A wheel reaches the fractional scales tests need. */
export async function zoomBy(page: Page, factor: number) {
  await page.getByTestId("canvas").evaluate((stage, { steps, deltaY }) => {
    const box = stage.getBoundingClientRect();

    for (let step = 0; step < steps; step++)
      stage.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          metaKey: true,
          clientX: box.x + stage.clientWidth / 2,
          clientY: box.y + stage.clientHeight / 2,
          deltaY,
        }),
      );
  }, wheelSteps(factor));
  // The canvas applies wheel input on the next frame.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}
