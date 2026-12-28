import { bodyOf, readClosedRoots } from "@draftroom/page-snapshot";
import { getChromeApi, type ChromeExtensionApi, type MessageListener } from "./chrome-api.ts";
import { startPicker, type PickerSession } from "./picker.ts";

declare global {
  var draftroomSnapshotPicker: PickerSession | undefined;
}

/** Hand a snapshot to the extension, which asks once more before it writes to the clipboard. */
async function writeOutside(
  { runtime }: Pick<ChromeExtensionApi, "runtime">,
  text: string,
  isWaiting: () => boolean,
): Promise<boolean> {
  const copy = Math.random();

  const reply: MessageListener = (message, sender, answer) => {
    if (message.kind === "still" && message.copy === copy && sender.id === runtime.id)
      answer({ wanted: isWaiting() });

    return false;
  };

  runtime.onMessage.addListener(reply);

  try {
    const answer = await runtime.sendMessage({ kind: "copy", text, copy });

    return answer !== undefined && "copied" in answer && answer.copied;
  } finally {
    runtime.onMessage.removeListener(reply);
  }
}

/** Start the picker on the active page, or end it when it already runs. */
function toggleSnapshotPicker(): void {
  const existing = globalThis.draftroomSnapshotPicker;
  const api = getChromeApi();
  const trees = api?.dom;

  if (trees !== undefined) readClosedRoots((host) => trees.openOrClosedShadowRoot(host));

  if (existing !== undefined) {
    const shown = existing.isShown();
    existing.stop();

    if (shown) return;
  }

  // A drawing, a data file or a feed is no page with elements to pick.
  if (bodyOf(document) === null) {
    void api?.runtime.sendMessage({ kind: "unable" }).catch(() => undefined);

    return;
  }

  globalThis.draftroomSnapshotPicker = startPicker(
    document,
    window,
    async (text, isWaiting) => api !== undefined && (await writeOutside(api, text, isWaiting)),
    () => {
      globalThis.draftroomSnapshotPicker = undefined;
    },
  );
}

toggleSnapshotPicker();
