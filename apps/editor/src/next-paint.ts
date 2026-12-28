/** A page in the background never paints, so the wait ends by itself. */
const longestWait = 250;

/** Resolve after the browser has shown what is on the page now. */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, longestWait);

    // The second frame begins after the first one was painted.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  });
}
