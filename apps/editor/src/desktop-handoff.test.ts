import { Redacted, Result } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayerId, PageId, RoomId } from "@draftroom/core";
import {
  buildOpenInDesktopUrl,
  rememberBrowserRoom,
  resolveDesktopHandoff,
} from "./desktop-handoff.ts";
import { parseDesktopLink } from "./desktop-link.ts";
import { isOpenLinksInDesktopEnabled, OPEN_LINKS_IN_DESKTOP_KEY } from "./preferences.ts";

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function stubLocalStorage(values: Map<string, string>, failRead = false) {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => {
        if (failRead) throw new Error("storage denied");

        return values.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
  });
}

afterEach(() => {
  if (originalLocalStorage !== undefined) {
    Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
  } else {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

const decide = (room: string, host: string) =>
  resolveDesktopHandoff({
    hash: "#room=" + room + "&token=t&server=wss%3A%2F%2F" + host + "%2Fws",
    search: "",
    isDesktop: false,
    openLinksInDesktop: true,
  }).kind;

describe("open links in desktop app setting", () => {
  it("defaults to off, reads saved boolean values, and falls back safely on corrupt or inaccessible storage", () => {
    const store = new Map<string, string>();
    stubLocalStorage(store);

    expect(isOpenLinksInDesktopEnabled()).toBe(false);

    store.set(OPEN_LINKS_IN_DESKTOP_KEY, "true");
    expect(isOpenLinksInDesktopEnabled()).toBe(true);

    store.set(OPEN_LINKS_IN_DESKTOP_KEY, "false");
    expect(isOpenLinksInDesktopEnabled()).toBe(false);

    store.set(OPEN_LINKS_IN_DESKTOP_KEY, "{not-valid-json");
    expect(isOpenLinksInDesktopEnabled()).toBe(false);

    store.set(OPEN_LINKS_IN_DESKTOP_KEY, '"true"');
    expect(isOpenLinksInDesktopEnabled()).toBe(false);

    stubLocalStorage(store, true);
    expect(isOpenLinksInDesktopEnabled()).toBe(false);
  });
});

describe("resolveDesktopHandoff and buildOpenInDesktopUrl", () => {
  it("stays in browser when disabled, inside desktop, for non-room links, or for insecure servers", () => {
    const roomHash = "#room=r1&token=view-tok&server=wss%3A%2F%2Fcollab.example.test%2Fws";

    expect(
      resolveDesktopHandoff({
        hash: roomHash,
        search: "",
        isDesktop: false,
        openLinksInDesktop: false,
      }),
    ).toEqual({ kind: "load-in-browser" });

    expect(
      resolveDesktopHandoff({
        hash: roomHash,
        search: "",
        isDesktop: true,
        openLinksInDesktop: true,
      }),
    ).toEqual({ kind: "load-in-browser" });

    expect(
      resolveDesktopHandoff({
        hash: "#file=local-1&page=p1",
        search: "",
        isDesktop: false,
        openLinksInDesktop: true,
      }),
    ).toEqual({ kind: "load-in-browser" });

    expect(
      resolveDesktopHandoff({
        hash: "#invite=inv-1&server=wss%3A%2F%2Fcollab.example.test%2Fws",
        search: "",
        isDesktop: false,
        openLinksInDesktop: true,
      }),
    ).toEqual({ kind: "load-in-browser" });

    expect(
      resolveDesktopHandoff({
        hash: "#room=r1&token=t1&server=ws%3A%2F%2Fcollab.example.test%2Fws",
        search: "",
        isDesktop: false,
        openLinksInDesktop: true,
      }),
    ).toEqual({ kind: "load-in-browser" });
  });

  it("hands off valid room links with token, page, and layer intact", () => {
    const decision = resolveDesktopHandoff({
      hash: "#room=room_9&token=viewer-secret&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws&page=p2&node=n5",
      search: "",
      isDesktop: false,
      openLinksInDesktop: true,
    });

    expect(decision.kind).toBe("handoff");

    if (decision.kind !== "handoff") throw new Error("Expected handoff");

    const reparsed = parseDesktopLink(decision.desktopUrl);
    expect(Result.isSuccess(reparsed)).toBe(true);

    if (Result.isFailure(reparsed) || reparsed.success.kind !== "room") {
      throw new Error("Expected valid desktop room link");
    }

    expect(reparsed.success.roomId).toBe(RoomId.make("room_9"));
    expect(reparsed.success.wsUrl).toBe("ws://127.0.0.1:4176/ws");
    expect(reparsed.success.pageId).toBe(PageId.make("p2"));
    expect(reparsed.success.layerId).toBe(LayerId.make("n5"));
    expect(reparsed.success.token).toBeDefined();

    if (reparsed.success.token !== undefined) {
      expect(Redacted.value(reparsed.success.token)).toBe("viewer-secret");
    }
  });

  it("builds desktop URLs from open rooms while keeping member session tokens private", () => {
    expect(
      buildOpenInDesktopUrl({
        config: null,
        pageId: PageId.make("p1"),
      }),
    ).toBeNull();

    const viewerUrl = buildOpenInDesktopUrl({
      config: {
        roomId: RoomId.make("room_v"),
        token: Redacted.make("viewer-token"),
        wsUrl: "wss://collab.example.test/ws",
        httpUrl: "https://collab.example.test",
        name: "Viewer",
        color: "#2563eb",
      },
      pageId: PageId.make("p2"),
      layerId: LayerId.make("card-1"),
    });

    expect(viewerUrl).not.toBeNull();

    if (viewerUrl === null) throw new Error("Expected viewer URL");

    const parsedViewer = parseDesktopLink(viewerUrl);
    expect(Result.isSuccess(parsedViewer)).toBe(true);

    if (Result.isFailure(parsedViewer) || parsedViewer.success.kind !== "room") {
      throw new Error("Expected room link");
    }

    expect(
      parsedViewer.success.token !== undefined ? Redacted.value(parsedViewer.success.token) : null,
    ).toBe("viewer-token");
    expect(parsedViewer.success.pageId).toBe(PageId.make("p2"));
    expect(parsedViewer.success.layerId).toBe(LayerId.make("card-1"));

    const memberUrl = buildOpenInDesktopUrl({
      config: {
        roomId: RoomId.make("room_m"),
        token: Redacted.make("private-member-session"),
        tokenKind: "member",
        wsUrl: "wss://collab.example.test/ws",
        httpUrl: "https://collab.example.test",
        name: "Member",
        color: "#6346ed",
      },
      pageId: PageId.make("p1"),
    });

    expect(memberUrl).not.toBeNull();
    expect(memberUrl).not.toContain("private-member-session");
  });

  it("says that the browser is signed in, without its session", () => {
    const origin = "https://collab.example.test";

    stubLocalStorage(
      new Map([
        [
          "draftroom.collab.sessions.v1",
          JSON.stringify({
            [origin]: {
              sessionToken: "private-member-session",
              memberId: "mem_1",
              principalId: "member:mem_1",
              email: "bob@example.test",
              displayName: "Bob",
              role: "editor",
              teamId: "team_1",
            },
          }),
        ],
      ]),
    );

    const decision = resolveDesktopHandoff({
      hash: "#room=room_9&token=viewer-secret&server=wss%3A%2F%2Fcollab.example.test%2Fws",
      search: "",
      isDesktop: false,
      openLinksInDesktop: true,
    });

    if (decision.kind !== "handoff") throw new Error("Expected handoff");
    expect(decision.desktopUrl).toContain("member=1");
    expect(decision.desktopUrl).toContain("token=viewer-secret");
    expect(decision.desktopUrl).not.toContain("private-member-session");
  });

  it("keeps a room in the browser tab that opened it, for that room and server only", () => {
    const saved = new Map<string, string>();

    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => {
        saved.set(key, value);
      },
    });

    try {
      expect(decide("room_1", "one.example.test")).toBe("handoff");
      rememberBrowserRoom({ roomId: RoomId.make("room_1"), wsUrl: "wss://one.example.test/ws" });
      expect(decide("room_1", "one.example.test")).toBe("load-in-browser");
      expect(decide("room_2", "one.example.test")).toBe("handoff");
      expect(decide("room_1", "two.example.test")).toBe("handoff");
      expect([...saved.values()].join()).not.toContain("token");
      saved.set([...saved.keys()].join(), "{broken");
      expect(decide("room_1", "one.example.test")).toBe("handoff");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
