import { Result } from "effect";
import type { LayerId, PageId } from "@draftroom/core";
import type { RoomConfig } from "./collab-config.ts";
import { parseUrlFragment } from "./deep-link.ts";
import { buildDesktopRoomLink, parseDesktopLink } from "./desktop-link.ts";

/** Outcome of checking whether an incoming browser URL should hand off to Draftroom Desktop. */
export type DesktopHandoffDecision =
  | { readonly kind: "load-in-browser" }
  | { readonly kind: "handoff"; readonly desktopUrl: string; readonly room: RoomConfig };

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
 * connecting to the room in the browser. Pure and side-effect free.
 */
export function resolveDesktopHandoff(input: ResolveDesktopHandoffInput): DesktopHandoffDecision {
  if (input.isDesktop || !input.openLinksInDesktop) {
    return { kind: "load-in-browser" };
  }

  const parsed = parseUrlFragment(input.hash, input.search, input.fallbackWsUrl);

  if (parsed.room === null) {
    return { kind: "load-in-browser" };
  }

  const desktopUrl = buildDesktopRoomLink({
    roomId: parsed.room.roomId,
    wsUrl: parsed.room.wsUrl,
    ...(parsed.room.token !== undefined && { token: parsed.room.token }),
    ...(parsed.target?.pageId !== undefined && { pageId: parsed.target.pageId }),
    ...(parsed.target?.layerId !== undefined && { layerId: parsed.target.layerId }),
  });

  if (Result.isFailure(parseDesktopLink(desktopUrl))) {
    return { kind: "load-in-browser" };
  }

  return {
    kind: "handoff",
    desktopUrl,
    room: parsed.room,
  };
}

/** Inputs for {@link buildOpenInDesktopUrl}. */
export type OpenInDesktopUrlInput = {
  readonly config: RoomConfig | null;
  readonly pageId: PageId;
  readonly layerId?: LayerId;
};

/**
 * Build a validated `draftroom://open#...` URI for the currently open shared room without ever
 * leaking a personal member session token.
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
