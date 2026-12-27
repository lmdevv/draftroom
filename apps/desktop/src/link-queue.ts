/** A page can send links faster than anyone can answer them, so only a few wait at once. */
export const MAX_WAITING_LINKS = 5;

/** Long enough to swallow a repeated link, short enough that a deliberate second click works. */
const REFUSAL_MS = 5_000;

/** `full` means too many earlier links have not shown their file yet. */
export type LinkOutcome = "done" | "full";

type QueuedLink = { readonly url: string; readonly replaceBlankTab: boolean };

/** Opens `draftroom://` links one at a time. */
export type LinkQueue = {
  readonly enqueue: (urls: readonly string[], replaceBlankTab: boolean) => Promise<void>;
};

async function report(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch {
    // A message that cannot be shown must not hold up the next link.
  }
}

/**
 * Open links in order. A link already waiting or being opened is not added again. A link that
 * fails is reported and never stops the ones after it.
 */
export function createLinkQueue(options: {
  readonly open: (link: QueuedLink) => Promise<LinkOutcome>;
  readonly reportFailed: () => Promise<void>;
  readonly reportIgnored: () => Promise<void>;
}): LinkQueue {
  const waiting: QueuedLink[] = [];
  let current: string | undefined;
  let running: Promise<void> | undefined;
  let ignored = false;

  async function drain(): Promise<void> {
    const next = waiting.shift();

    if (next === undefined) {
      if (ignored) {
        ignored = false;
        await report(options.reportIgnored);

        return await drain();
      }

      running = undefined;

      return undefined;
    }

    current = next.url;

    try {
      if ((await options.open(next)) === "full") ignored = true;
    } catch {
      await report(options.reportFailed);
    }

    current = undefined;

    return await drain();
  }

  return {
    enqueue: (urls, replaceBlankTab) => {
      for (const [index, url] of urls.entries()) {
        if (url === current || waiting.some((item) => item.url === url)) continue;

        if (waiting.length >= MAX_WAITING_LINKS) ignored = true;
        else waiting.push({ url, replaceBlankTab: replaceBlankTab && index === 0 });
      }

      running ??= drain();

      return running;
    },
  };
}

/** Servers the person refused a moment ago. */
export type RecentRefusals = {
  readonly add: (origin: string) => void;
  readonly has: (origin: string) => boolean;
};

export function createRecentRefusals(now: () => number = Date.now): RecentRefusals {
  const until = new Map<string, number>();

  return {
    add: (origin) => {
      until.set(origin, now() + REFUSAL_MS);
    },
    has: (origin) => {
      const end = until.get(origin);

      if (end === undefined) return false;

      if (end > now()) return true;
      until.delete(origin);

      return false;
    },
  };
}
