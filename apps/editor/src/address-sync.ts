import { Option, Schema } from "effect";
import { LayerId, PageId } from "@draftroom/core";
import { parseRoomFragment, wsUrlToHttpUrl } from "./collab-config.ts";
import type { DeepLinkContext, LinkTarget } from "./deep-link.ts";

/** Refill interval per `history.replaceState` token (~3.1/sec steady state, <= 95 per 30s). */
export const ADDRESS_SYNC_INTERVAL_MS = 320;

/** Burst capacity allowing a quick pair of changes (e.g. select then clear) without delay. */
const ADDRESS_SYNC_BURST = 2;

/** How long to wait after the browser refused an address. Its limits count 10 to 30 seconds. */
export const ADDRESS_SYNC_RETRY_MS = 5_000;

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
  /** Replace the address. `false` means that the browser refused and the old address is still there. */
  readonly replaceHash: (hash: string) => boolean;
};

/** Explicit clock and timer capability injected into {@link createAddressSync}. */
export type AddressClock = {
  readonly now: () => number;
  readonly schedule: (callback: () => void, delayMs: number) => () => void;
};

/** Imperative, zero-rerender controller for grouped browser address updates. */
export type AddressSyncController = {
  readonly sync: (state: AddressState) => void;
  /**
   * Write a waiting change and tell where the tab is, for the next load. Null means that the address
   * says it better, such as a link that nobody opened yet. The page can still change its address
   * between the moment it is `asked` to go away and the moment it is `gone`.
   */
  readonly leave: (moment: "asked" | "gone") => LeftAddress | null;
  /** Stop following the editor while `open` is not ready to be named, or while a link opens. */
  readonly pause: (open: DeepLinkContext) => void;
  /** Someone changed the address, with a link or by going back. It is no longer the editor's. */
  readonly followed: () => void;
  readonly dispose: () => void;
};

const AddressSyncHistorySchema = Schema.Struct({
  draftroomAddressSync: Schema.Literal(true),
});

/** Whether a `window.history.state` object was written by {@link createAddressSync}. */
export const isAddressSyncHistoryState = Schema.is(AddressSyncHistorySchema);

/** The document, page and selection of a tab when it was left. */
const LeftAddressSchema = Schema.Struct({
  /** The addresses a reload can have started from, without their secrets. */
  from: Schema.Array(Schema.String),
  document: Schema.String,
  pageId: PageId,
  layerId: Schema.optionalKey(LayerId),
});

/** See {@link LeftAddressSchema}. It holds no tokens. */
export type LeftAddress = typeof LeftAddressSchema.Type;

const LeftAddressJson = Schema.fromJsonString(LeftAddressSchema);

/** Text for the tab's own storage. */
export const encodeLeftAddress = Schema.encodeSync(LeftAddressJson);

const decodeLeftAddress = Schema.decodeUnknownOption(LeftAddressJson);

function hashParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
}

function param(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key)?.trim();

  return value === undefined || value.length === 0 ? undefined : value;
}

function addressWithoutSecrets(hash: string): string {
  const params = hashParams(hash);
  const kept = new URLSearchParams();

  for (const key of ["file", "room", "server", "page", "node"]) {
    const value = param(params, key);

    if (value !== undefined) kept.set(key, value);
  }

  return kept.toString();
}

/** A room ID is only unique on one server, so the server's origin belongs to the document. */
function roomDocument(roomId: string, wsUrl: string): string {
  return "room:" + wsUrlToHttpUrl(wsUrl) + ":" + roomId;
}

function openDocument(context: DeepLinkContext): string {
  switch (context.kind) {
    case "desktop":
      return "desktop";
    case "local":
      return "local:" + context.fileId;
    case "room":
      return roomDocument(context.roomId, context.wsUrl);
  }

  return context satisfies never;
}

/** Whether an address names a document, and that document is not the open one. */
export function namesOtherDocument(hash: string, context: DeepLinkContext): boolean {
  if (context.kind === "desktop") return false;
  const params = hashParams(hash);
  const roomId = param(params, "room");

  if (roomId !== undefined) {
    const room = parseRoomFragment(hash);

    // Without a server or a token, a link means the room wherever it is open.
    if (room === null) return context.kind !== "room" || context.roomId !== roomId;

    return roomDocument(room.roomId, room.wsUrl) !== openDocument(context);
  }

  const fileId = param(params, "file");

  return fileId !== undefined && (context.kind !== "local" || context.fileId !== fileId);
}

/**
 * Compute the canonical URL fragment for the current document, page, and single selected layer,
 * or `null` when the browser address must be left untouched (desktop app, unconsumed invite link,
 * or an active comment link with no layer selection).
 *
 * Security invariant: never injects any secret or token that is not already present in
 * `currentHash` for the same room on the same server, and never carries `invite` forward.
 */
export function buildSyncedHash(currentHash: string, state: AddressState): string | null {
  if (state.context.kind === "desktop") return null;

  const existing = hashParams(currentHash);

  // Never overwrite or copy an unconsumed invitation token.
  if (existing.has("invite")) return null;

  const sameDocument =
    existing.has(state.context.kind === "local" ? "file" : "room") &&
    !namesOtherDocument(currentHash, state.context);

  // Keep a comment deep link intact on its document and page until a layer is selected or the page changes.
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

    if (sameDocument) {
      for (const key of roomPassthroughParams) {
        const value = param(existing, key);

        if (value !== undefined) next.set(key, value);
      }
    }

    next.set("server", state.context.wsUrl);
  }

  next.set("page", state.pageId);

  if (state.layerId !== undefined) next.set("node", state.layerId);

  return "#" + next.toString();
}

/** How this page load began. */
export type PageStart = {
  readonly hash: string;
  /** The address has the history state of {@link createAddressSync}. */
  readonly marked: boolean;
  /** The browser loaded the same tab again. */
  readonly reload: boolean;
  /** Storage text from {@link encodeLeftAddress}. */
  readonly left: string | null;
};

function leftFor({ hash, left }: PageStart): LeftAddress | null {
  const decoded = Option.getOrNull(decodeLeftAddress(left));

  return decoded?.from.includes(addressWithoutSecrets(hash)) === true ? decoded : null;
}

/**
 * Whether the editor wrote the address of this page load. A browser that reads the address of a
 * reload before the editor changes it once more loses the history state.
 */
export function startedFromOwnAddress(start: PageStart): boolean {
  return start.marked || (start.reload && leftFor(start) !== null);
}

/** The local file that the tab showed before a reload, or that its address names. */
export function fileAtStart(start: PageStart): string | undefined {
  const left = startedFromOwnAddress(start) ? leftFor(start) : null;

  if (left !== null)
    return left.document.startsWith("local:") ? left.document.slice("local:".length) : undefined;

  const params = hashParams(start.hash);

  return param(params, "room") === undefined ? param(params, "file") : undefined;
}

/**
 * The page and layer to open when the page loads. A link says what to open. An address that the
 * editor wrote opens the stored document, because that address can be a moment older.
 */
export function startupTarget(input: {
  readonly start: PageStart;
  readonly target: LinkTarget | null;
  /** What this page load opened, or null when it is no stored document. */
  readonly context: DeepLinkContext | null;
}): LinkTarget | null {
  const { start, target, context } = input;

  if (!startedFromOwnAddress(start) || context?.kind === "desktop") return target;

  // The address of a file whose storage can no longer be read. The editor already says so.
  if (context === null) return target?.fileId === undefined ? target : null;
  const left = leftFor(start);

  if (left !== null && left.document === openDocument(context)) {
    return {
      ...(context.kind === "local" ? { fileId: context.fileId } : { roomId: context.roomId }),
      pageId: left.pageId,
      ...(left.layerId !== undefined && { layerId: left.layerId }),
    };
  }

  return namesOtherDocument(start.hash, context) ? null : target;
}

/**
 * Create a token-bucket throttled controller that keeps the browser hash in sync with the open
 * document, page and selection without adding history entries or exceeding browser `replaceState`
 * limits. An address that someone pasted stays until its document is open or another one is opened.
 */
export function createAddressSync(options: {
  readonly history: AddressHistory;
  readonly clock: AddressClock;
  /** The address at the start is one that the editor wrote, so it can be replaced. */
  readonly ownAddress?: boolean;
  readonly intervalMs?: number;
  readonly burst?: number;
}): AddressSyncController {
  const { history, clock } = options;
  const intervalMs = options.intervalMs ?? ADDRESS_SYNC_INTERVAL_MS;
  const capacity = Math.max(1, options.burst ?? ADDRESS_SYNC_BURST);
  let tokens = capacity;
  let refilledAt = clock.now();
  let pending: AddressState | null = null;
  /** What the tab shows, or null while a link or a room is still opening. */
  let shown: AddressState | null = null;
  /** The open document, also while it cannot be named yet. */
  let open: DeepLinkContext | null = null;
  let leftFrom: readonly string[] = [];
  let cancelTimer: (() => void) | null = null;
  /** The last address that belonged to the open document. */
  let own = options.ownAddress === true ? history.currentHash() : null;
  /** An address of another document, and the document that was open when it appeared. */
  let foreign: { readonly hash: string; readonly document: string } | null = null;

  function stopTimer() {
    cancelTimer?.();
    cancelTimer = null;
  }

  function clearPending() {
    stopTimer();
    pending = null;
  }

  function mayReplace(hash: string, { context }: AddressState): boolean {
    if (!namesOtherDocument(hash, context)) {
      own = hash;
      foreign = null;

      return true;
    }

    if (hash === own) return true;
    const document = openDocument(context);

    if (foreign?.hash !== hash) foreign = { hash, document };

    return foreign.document !== document;
  }

  /** The address for a state, or null when the present one is not ours to change. */
  function addressFor(state: AddressState): string | null {
    const hash = history.currentHash();

    return mayReplace(hash, state) ? buildSyncedHash(hash, state) : null;
  }

  function replace(hash: string): boolean {
    if (!history.replaceHash(hash)) return false;
    own = history.currentHash();
    foreign = null;

    return true;
  }

  function write() {
    stopTimer();

    if (pending === null) return;
    const hash = addressFor(pending);

    if (hash === null || hash === history.currentHash()) {
      pending = null;

      return;
    }

    const now = clock.now();
    tokens = Math.min(capacity, tokens + Math.max(0, now - refilledAt) / intervalMs);
    refilledAt = now;

    if (tokens >= 1) {
      if (replace(hash)) {
        tokens -= 1;
        pending = null;

        return;
      }

      tokens = 1 - ADDRESS_SYNC_RETRY_MS / intervalMs;
    }

    cancelTimer = clock.schedule(write, Math.max(1, Math.ceil((1 - tokens) * intervalMs)));
  }

  function dispose() {
    clearPending();
    shown = null;
  }

  return {
    sync(state) {
      shown = state;
      open = state.context;
      pending = state;
      write();
    },
    leave(moment) {
      clearPending();
      const before = history.currentHash();
      const from = addressWithoutSecrets(before);
      leftFrom = moment === "asked" ? [from] : [...new Set([...leftFrom, from])];

      if (shown === null) return null;
      const hash = addressFor(shown);

      if (hash === null) return null;

      if (hash !== before) replace(hash);

      return {
        from: leftFrom,
        document: openDocument(shown.context),
        pageId: shown.pageId,
        ...(shown.layerId !== undefined && { layerId: shown.layerId }),
      };
    },
    pause(context) {
      dispose();
      open = context;
    },
    followed() {
      const hash = history.currentHash();
      own = null;

      // The document open now is the one the link stands over, even if nothing is written until later.
      foreign =
        open !== null && namesOtherDocument(hash, open)
          ? { hash, document: openDocument(open) }
          : null;
    },
    dispose,
  };
}
