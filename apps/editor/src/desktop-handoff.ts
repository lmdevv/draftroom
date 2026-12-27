import { Option, Result, Schema } from "effect";
import { RoomId, type LayerId, type PageId } from "@draftroom/core";
import { wsUrlToHttpUrl, type RoomConfig } from "./collab-config.ts";
import { parseUrlFragment } from "./deep-link.ts";
import { buildDesktopRoomLink, parseDesktopLink } from "./desktop-link.ts";
import { getStoredMemberSession } from "./share-client.ts";

const BROWSER_ROOMS_KEY = "draftroom.browserRooms.v1";

const BrowserRooms = Schema.Array(Schema.Struct({ server: Schema.String, roomId: RoomId }));

const decodeBrowserRooms = Schema.decodeUnknownOption(Schema.fromJsonString(BrowserRooms));

type RoomAddress = Pick<RoomConfig, "roomId" | "wsUrl">;

/** Rooms that this browser tab opened itself. They survive a reload, but not the tab. */
function browserRooms(): typeof BrowserRooms.Type {
  if (!("sessionStorage" in globalThis)) return [];

  try {
    return Option.getOrElse(
      decodeBrowserRooms(globalThis.sessionStorage.getItem(BROWSER_ROOMS_KEY)),
      () => [],
    );
  } catch {
    return [];
  }
}

function isBrowserRoom({ roomId, wsUrl }: RoomAddress): boolean {
  const server = wsUrlToHttpUrl(wsUrl);

  return browserRooms().some((room) => room.roomId === roomId && room.server === server);
}

/** Keep opening this room in this browser tab instead of the desktop app. */
export function rememberBrowserRoom(room: RoomAddress): void {
  if (!("sessionStorage" in globalThis) || isBrowserRoom(room)) return;

  try {
    globalThis.sessionStorage.setItem(
      BROWSER_ROOMS_KEY,
      JSON.stringify([
        ...browserRooms(),
        { server: wsUrlToHttpUrl(room.wsUrl), roomId: room.roomId },
      ]),
    );
  } catch {
    // Without storage, a reload shows the choice again.
  }
}

/** Outcome of checking whether an incoming browser URL should hand off to Draftroom Desktop. */
export type DesktopHandoffDecision =
  | { readonly kind: "load-in-browser" }
  | { readonly kind: "handoff"; readonly desktopUrl: string };

/** Inputs for {@link resolveDesktopHandoff}. */
export type ResolveDesktopHandoffInput = {
  readonly hash: string;
  readonly search: string;
  readonly isDesktop: boolean;
  readonly openLinksInDesktop: boolean;
  readonly fallbackWsUrl?: string;
};

/**
 * Decide whether an initial browser navigation should hand off to Draftroom Desktop instead of
 * connecting to the room in the browser. A room this tab already opened stays in the browser.
 */
export function resolveDesktopHandoff(input: ResolveDesktopHandoffInput): DesktopHandoffDecision {
  if (input.isDesktop || !input.openLinksInDesktop) {
    return { kind: "load-in-browser" };
  }

  const parsed = parseUrlFragment(input.hash, input.search, input.fallbackWsUrl);

  if (parsed.room === null || isBrowserRoom(parsed.room)) {
    return { kind: "load-in-browser" };
  }

  const desktopUrl = buildDesktopRoomLink({
    roomId: parsed.room.roomId,
    wsUrl: parsed.room.wsUrl,
    ...(parsed.room.token !== undefined && { token: parsed.room.token }),
    ...(parsed.target?.pageId !== undefined && { pageId: parsed.target.pageId }),
    ...(parsed.target?.layerId !== undefined && { layerId: parsed.target.layerId }),
    fromMember: getStoredMemberSession(parsed.room.httpUrl) !== null,
  });

  if (Result.isFailure(parseDesktopLink(desktopUrl))) {
    return { kind: "load-in-browser" };
  }

  return {
    kind: "handoff",
    desktopUrl,
  };
}

/** Inputs for {@link buildOpenInDesktopUrl}. */
export type OpenInDesktopUrlInput = {
  readonly config: RoomConfig | null;
  readonly pageId: PageId;
  readonly layerId?: LayerId;
};

/**
 * Build a validated `draftroom://open#...` URI for the currently open shared room. A member session
 * stays in this browser. The link only says that there is one.
 */
export function buildOpenInDesktopUrl(input: OpenInDesktopUrlInput): string | null {
  if (input.config === null) return null;

  const linkToken =
    input.config.tokenKind === "member"
      ? input.config.shareToken
      : (input.config.token ?? input.config.shareToken);

  const url = buildDesktopRoomLink({
    roomId: input.config.roomId,
    wsUrl: input.config.wsUrl,
    ...(linkToken !== undefined && { token: linkToken }),
    pageId: input.pageId,
    ...(input.layerId !== undefined && { layerId: input.layerId }),
    fromMember:
      input.config.tokenKind === "member" || getStoredMemberSession(input.config.httpUrl) !== null,
  });

  return Result.isSuccess(parseDesktopLink(url)) ? url : null;
}

/**
 * Ask the browser to invoke the OS handler for a `draftroom://` link without unloading the page
 * or leaving the link token in the DOM.
 */
export function openDesktopUrl(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener noreferrer";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
}
