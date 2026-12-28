const probeKey = "draftroom.probe";

/** Room for what a file says beside its layers, such as its name and its place in the list. */
const besideLayers = 2_000;

/**
 * Whether the storage of this browser can take more text of this length. Browsers do not tell their
 * limit, so this writes as much and takes it away again.
 */
export function hasStorageRoom(characters: number): boolean {
  if (!("localStorage" in globalThis)) return true;

  try {
    localStorage.setItem(probeKey, " ".repeat(characters + besideLayers));

    return true;
  } catch {
    return false;
  } finally {
    localStorage.removeItem(probeKey);
  }
}
