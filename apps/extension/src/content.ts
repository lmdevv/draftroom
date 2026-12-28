import { getChromeApi } from "./chrome-api.ts";
import { startPicker, type PickerSession } from "./picker.ts";

declare global {
  var draftroomSnapshotPicker: PickerSession | undefined;
}

/** Start the picker on the active page, or end it when it already runs. */
function toggleSnapshotPicker(): void {
  const existing = globalThis.draftroomSnapshotPicker;

  if (existing !== undefined) {
    existing.stop();

    return;
  }

  globalThis.draftroomSnapshotPicker = startPicker(
    document,
    window,
    async (text) => {
      const answer = await getChromeApi()?.runtime.sendMessage({ kind: "copy", text });

      return answer?.copied === true;
    },
    () => {
      globalThis.draftroomSnapshotPicker = undefined;
    },
  );
}

toggleSnapshotPicker();
