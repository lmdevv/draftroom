import {
  encodeLeftAddress,
  isAddressSyncHistoryState,
  type LeftAddress,
  type PageStart,
} from "./address-sync.ts";

const leftAddressKey = "draftroom.address.v1";

/**
 * Keep where this tab was for its next load. A browser reads the address of a reload before the page
 * can change it.
 */
export function keepLeftAddress(left: LeftAddress): void {
  try {
    sessionStorage.setItem(leftAddressKey, encodeLeftAddress(left));
  } catch {
    // Without storage, a reload opens the address as it was a moment before.
  }
}

/** Forget what an earlier reload was meant to open. */
export function forgetLeftAddress(): void {
  try {
    sessionStorage.removeItem(leftAddressKey);
  } catch {
    // Nothing was kept without storage.
  }
}

function readLeftAddress(): string | null {
  try {
    return sessionStorage.getItem(leftAddressKey);
  } catch {
    return null;
  }
}

/** Read how this page load began. Call it before {@link forgetLeftAddress}. */
export function readPageStart(): PageStart {
  const [navigation] = performance.getEntriesByType("navigation");

  return {
    hash: window.location.hash,
    marked: isAddressSyncHistoryState(window.history.state),
    reload: navigation instanceof PerformanceNavigationTiming && navigation.type === "reload",
    left: readLeftAddress(),
  };
}
