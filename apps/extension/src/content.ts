import { startPicker, type PickerSession } from "./picker.ts";

declare global {
  var draftroomSnapshotPicker: PickerSession | undefined;
}

/** Toggle the Draftroom Snapshot element picker on the active page. */
export function toggleSnapshotPicker(): boolean {
  const existing = globalThis.draftroomSnapshotPicker;

  if (existing !== undefined) {
    existing.stop();
    globalThis.draftroomSnapshotPicker = undefined;

    return false;
  }

  globalThis.draftroomSnapshotPicker = startPicker(document, window, () => {
    globalThis.draftroomSnapshotPicker = undefined;
  });

  return true;
}

toggleSnapshotPicker();
