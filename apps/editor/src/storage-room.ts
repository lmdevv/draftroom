const probeKey = "draftroom.probe";

/** Smaller additions are saved without asking first. */
const largeAddition = 200_000;

/**
 * Whether the storage of this browser can take more text of this length. Browsers do not tell their
 * limit, so this writes as much and takes it away again.
 */
export function hasStorageRoom(characters: number): boolean {
  if (characters < largeAddition || !("localStorage" in globalThis)) return true;

  try {
    localStorage.setItem(probeKey, " ".repeat(characters));

    return true;
  } catch {
    return false;
  } finally {
    localStorage.removeItem(probeKey);
  }
}
