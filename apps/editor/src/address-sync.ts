import { Schema } from "effect";
import type { LayerId, PageId } from "@draftroom/core";
import type { DeepLinkContext } from "./deep-link.ts";

/** Refill interval per `history.replaceState` token (~3.1/sec steady state, <= 95 per 30s). */
export const ADDRESS_SYNC_INTERVAL_MS = 320;

/** Burst capacity allowing a quick pair of changes (e.g. select then clear) without delay. */
const ADDRESS_SYNC_BURST = 2;

/** History state marker stored by address sync so reloads keep the reload camera. */
export const ADDRESS_SYNC_HISTORY_STATE = { draftroomAddressSync: true } as const;

const roomPassthroughParams = ["token", "name", "color", "member"] as const;

/** Active editor location reflected in the browser address bar. */
export type AddressState = {
  readonly context: DeepLinkContext;
  readonly pageId: PageId;
  /** Present only when exactly one existing layer is selected on the open page. */
  readonly layerId?: LayerId;
};

/** Browser history adapter injected into {@link createAddressSync}. */
export type AddressHistory = {
  readonly currentHash: () => string;
  readonly replaceHash: (hash: string) => void;
};

/** Explicit clock and timer capability injected into {@link createAddressSync}. */
export type AddressClock = {
  readonly now: () => number;
  readonly schedule: (callback: () => void, delayMs: number) => () => void;
};

/** Imperative, zero-rerender controller for grouped browser address updates. */
export type AddressSyncController = {
  readonly sync: (state: AddressState) => void;
  readonly flush: () => void;
  readonly pause: () => void;
  readonly dispose: () => void;
};

const AddressSyncHistorySchema = Schema.Struct({
  draftroomAddressSync: Schema.Literal(true),
});

/** Whether a `window.history.state` object was written by {@link createAddressSync}. */
export const isAddressSyncHistoryState = Schema.is(AddressSyncHistorySchema);

/**
 * Compute the canonical URL fragment for the current document, page, and single selected layer,
 * or `null` when the browser address must be left untouched (desktop app, unconsumed invite link,
 * or an active comment link with no layer selection).
 *
 * Security invariant: never injects any secret or token that is not already present in
 * `currentHash` for the same room, and never carries `invite` forward.
 */
export function buildSyncedHash(currentHash: string, state: AddressState): string | null {
  if (state.context.kind === "desktop") return null;

  const trimmed = currentHash.startsWith("#") ? currentHash.slice(1) : currentHash;
  const existing = new URLSearchParams(trimmed);

  // Never overwrite or copy an unconsumed invitation token.
  if (existing.has("invite")) return null;

  // Keep a comment deep link intact on its document and page until a layer is selected or the page changes.
  const sameDocument =
    state.context.kind === "local"
      ? existing.get("file")?.trim() === state.context.fileId
      : existing.get("room")?.trim() === state.context.roomId;

  if (
    state.layerId === undefined &&
    sameDocument &&
    existing.has("comment") &&
    existing.get("page") === state.pageId
  ) {
    return null;
  }

  const next = new URLSearchParams();

  if (state.context.kind === "local") {
    next.set("file", state.context.fileId);
  } else {
    next.set("room", state.context.roomId);

    // Only preserve room parameters that are ALREADY in the current address bar for this exact room.
    if (existing.get("room")?.trim() === state.context.roomId) {
      for (const key of roomPassthroughParams) {
        const value = existing.get(key)?.trim();

        if (value !== undefined && value.length > 0) next.set(key, value);
      }
    }

    next.set("server", state.context.wsUrl);
  }

  next.set("page", state.pageId);

  if (state.layerId !== undefined) next.set("node", state.layerId);

  return "#" + next.toString();
}

function locationKey(state: AddressState): string {
  switch (state.context.kind) {
    case "desktop":
      return "desktop";
    case "local":
      return "local:" + state.context.fileId + ":" + state.pageId;
    case "room":
      return "room:" + state.context.roomId + ":" + state.context.wsUrl + ":" + state.pageId;
  }

  return state.context satisfies never;
}

/**
 * Create a token-bucket throttled controller that keeps the browser hash in sync with page and
 * selection changes without adding history entries or exceeding browser `replaceState` limits.
 * File and page switches apply immediately so reloads never land on a stale document or page.
 */
export function createAddressSync(options: {
  readonly history: AddressHistory;
  readonly clock: AddressClock;
  readonly intervalMs?: number;
  readonly burst?: number;
}): AddressSyncController {
  const intervalMs = options.intervalMs ?? ADDRESS_SYNC_INTERVAL_MS;
  const capacity = Math.max(1, options.burst ?? ADDRESS_SYNC_BURST);
  let tokens = capacity;
  let lastRefillAt: number | null = null;
  let lastLocation: string | null = null;
  let pendingState: AddressState | null = null;
  let cancelTimer: (() => void) | null = null;

  function clearPending() {
    if (cancelTimer !== null) {
      cancelTimer();
      cancelTimer = null;
    }

    pendingState = null;
  }

  function refill(now: number) {
    if (lastRefillAt === null) {
      lastRefillAt = now;

      return;
    }

    const elapsed = Math.max(0, now - lastRefillAt);

    if (elapsed === 0) return;
    tokens = Math.min(capacity, tokens + elapsed / intervalMs);
    lastRefillAt = now;
  }

  function commit(state: AddressState, consumeToken: boolean) {
    const currentHash = options.history.currentHash();
    const nextHash = buildSyncedHash(currentHash, state);

    if (nextHash === null || nextHash === currentHash) return;
    const now = options.clock.now();
    refill(now);
    options.history.replaceHash(nextHash);
    lastLocation = locationKey(state);

    if (consumeToken) tokens = Math.max(0, tokens - 1);
  }

  function flush() {
    if (cancelTimer !== null) {
      cancelTimer();
      cancelTimer = null;
    }

    if (pendingState === null) return;
    const state = pendingState;
    pendingState = null;
    commit(state, true);
  }

  function sync(state: AddressState) {
    const currentHash = options.history.currentHash();
    const nextHash = buildSyncedHash(currentHash, state);

    if (nextHash === null || nextHash === currentHash) {
      clearPending();
      lastLocation = locationKey(state);

      return;
    }

    const nextLocation = locationKey(state);
    const locationChanged = lastLocation !== nextLocation;

    if (locationChanged) {
      clearPending();
      commit(state, false);

      return;
    }

    const now = options.clock.now();
    refill(now);

    if (tokens >= 1) {
      clearPending();
      commit(state, true);

      return;
    }

    pendingState = state;
    const waitMs = Math.max(1, Math.ceil((1 - tokens) * intervalMs));
    cancelTimer ??= options.clock.schedule(flush, waitMs);
  }

  return {
    sync,
    flush,
    pause: clearPending,
    dispose: clearPending,
  };
}
