import type { Page } from "@playwright/test";

/** The zoom buttons and keys double or halve. Pinch reaches the fractional scales that tests need. */
export async function zoomBy(page: Page, factor: number) {
  await page.getByTestId("canvas").evaluate((stage, scale) => {
    const box = stage.getBoundingClientRect();

    stage.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        clientX: box.x + stage.clientWidth / 2,
        clientY: box.y + stage.clientHeight / 2,
        deltaY: -250 * Math.log(scale),
      }),
    );
  }, factor);
  // The canvas applies wheel input on the next frame.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}
