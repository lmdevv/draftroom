import { Redacted, Result } from "effect";
import { describe, expect, it } from "vitest";
import { LayerId, PageId, RoomId } from "@draftroom/core";
import {
  buildDesktopInviteLink,
  buildDesktopRoomLink,
  MAX_DESKTOP_LINK_LENGTH,
  parseDesktopLink,
  toInviteFragment,
  toRoomFragment,
} from "./desktop-link.ts";

describe("parseDesktopLink and buildDesktopRoomLink", () => {
  it("parses and round-trips room links with optional token, page, and layer", () => {
    const built = buildDesktopRoomLink({
      roomId: RoomId.make("room_alpha"),
      wsUrl: "wss://collab.example.test/ws",
      token: Redacted.make("view-token-123"),
      pageId: PageId.make("page-2"),
      layerId: LayerId.make("hero-card"),
    });

    expect(built.startsWith("draftroom://open#")).toBe(true);
    const parsed = parseDesktopLink(built);
    expect(Result.isSuccess(parsed)).toBe(true);

    if (Result.isFailure(parsed) || parsed.success.kind !== "room") {
      throw new Error("Expected room link");
    }

    expect(parsed.success.roomId).toBe(RoomId.make("room_alpha"));
    expect(parsed.success.httpOrigin).toBe("https://collab.example.test");
    expect(parsed.success.wsUrl).toBe("wss://collab.example.test/ws");
    expect(parsed.success.token).toBeDefined();

    if (parsed.success.token !== undefined) {
      expect(Redacted.value(parsed.success.token)).toBe("view-token-123");
    }

    expect(parsed.success.pageId).toBe(PageId.make("page-2"));
    expect(parsed.success.layerId).toBe(LayerId.make("hero-card"));

    const fragment = Redacted.value(toRoomFragment(parsed.success));
    expect(fragment).toContain("room=room_alpha");
    expect(fragment).toContain("token=view-token-123");
    expect(fragment).toContain("page=page-2");
    expect(fragment).toContain("node=hero-card");
  });

  it("says that the sender is signed in without accepting any other value", () => {
    const input = { roomId: RoomId.make("room_alpha"), wsUrl: "wss://collab.example.test/ws" };
    const parsed = parseDesktopLink(buildDesktopRoomLink({ ...input, fromMember: true }));

    if (Result.isFailure(parsed) || parsed.success.kind !== "room") {
      throw new Error("Expected room link");
    }

    expect(parsed.success.fromMember).toBe(true);
    expect(Redacted.value(toRoomFragment(parsed.success))).toContain("member=1");
    expect(buildDesktopRoomLink({ ...input, fromMember: false })).not.toContain("member");
    expect(Result.isFailure(parseDesktopLink(buildDesktopRoomLink(input) + "&member=yes"))).toBe(
      true,
    );
  });

  it("accepts loopback ws:// servers, tokenless team links, and encoded page/layer IDs", () => {
    const teamUrl =
      "DRAFTROOM://open#room=studio_7&server=ws%3A%2F%2F127.0.0.1%3A4176%2Fws&page=Page%202&node=Card%2B1";

    const parsed = parseDesktopLink(teamUrl);
    expect(Result.isSuccess(parsed)).toBe(true);

    if (Result.isFailure(parsed) || parsed.success.kind !== "room") {
      throw new Error("Expected room link");
    }

    expect(parsed.success.roomId).toBe(RoomId.make("studio_7"));
    expect(parsed.success.httpOrigin).toBe("http://127.0.0.1:4176");
    expect(parsed.success.wsUrl).toBe("ws://127.0.0.1:4176/ws");
    expect(parsed.success.token).toBeUndefined();
    expect(parsed.success.pageId).toBe(PageId.make("Page 2"));
    expect(parsed.success.layerId).toBe(LayerId.make("Card+1"));
  });

  it("parses invitation links with redacted tokens and optional room IDs", () => {
    const built = buildDesktopInviteLink({
      inviteToken: Redacted.make("inv-secret-99"),
      wsUrl: "wss://collab.example.test/ws",
      roomId: RoomId.make("room_inv"),
    });

    const parsed = parseDesktopLink(built);
    expect(Result.isSuccess(parsed)).toBe(true);

    if (Result.isFailure(parsed) || parsed.success.kind !== "invite") {
      throw new Error("Expected invite link");
    }

    expect(Redacted.value(parsed.success.inviteToken)).toBe("inv-secret-99");
    expect(parsed.success.httpOrigin).toBe("https://collab.example.test");
    expect(parsed.success.wsUrl).toBe("wss://collab.example.test/ws");
    expect(parsed.success.roomId).toBe(RoomId.make("room_inv"));
    expect(Redacted.value(toInviteFragment(parsed.success))).toContain("invite=inv-secret-99");
  });

  it("rejects non-draftroom schemes, credentials, wrong hosts, paths, and query strings", () => {
    const secret = "top-secret-token-xyz";

    const hostileLinks = [
      "",
      "not a url",
      "https://example.com/#room=r1&server=wss://collab.example.test/ws&token=" + secret,
      "http://127.0.0.1:4175/#room=r1&server=ws://127.0.0.1:4176/ws&token=" + secret,
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "draftroom-evil://open#room=r1&server=wss://collab.example.test/ws",
      "draftroom://user:pass@open#room=r1&server=wss://collab.example.test/ws&token=" + secret,
      "draftroom://@open#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open:443#room=r1&server=wss://collab.example.test/ws",
      "draftroom://exec#room=r1&server=wss://collab.example.test/ws",
      "draftroom://settings#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open/etc/passwd#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open/../secret#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open/foo/..#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open?room=r1&server=wss://collab.example.test/ws&token=" + secret,
      "draftroom://open?cmd=calc#room=r1&server=wss://collab.example.test/ws",
      "draftroom://open#room=r1&server=wss%3A%2F%2Fuser%3Apass%40collab.example.test%2Fws&token=" +
        secret,
      "draftroom://open#room=r1&server=ws%3A%2F%2Fuser%40127.0.0.1%3A4176%2Fws",
    ];

    for (const link of hostileLinks) {
      const result = parseDesktopLink(link);
      expect(Result.isFailure(result)).toBe(true);

      if (Result.isFailure(result)) {
        expect(result.failure.message).not.toContain(secret);
      }
    }
  });

  it("rejects missing parts, unknown/duplicate parameters, insecure remote servers, very long input, and bad encodings", () => {
    const secret = "never-leak-this-token";

    const invalidCases = [
      "draftroom://open",
      "draftroom://open#",
      "draftroom://open#room=r1",
      "draftroom://open#server=wss://collab.example.test/ws",
      "draftroom://open#invite=" + secret,
      "draftroom://open#room=r1&server=ws://collab.example.test/ws&token=" + secret,
      "draftroom://open#room=r1&server=https://collab.example.test/ws",
      "draftroom://open#room=r1&server=wss://*.example.test/ws",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws%3Fextra%3D1",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws%23frag",
      "draftroom://open#room=r1&server=wss://collab.example.test/../admin",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&cmd=run",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&file=/etc/passwd",
      "draftroom://open#room=r1&room=r2&server=wss://collab.example.test/ws",
      "draftroom://open#invite=inv1&token=" + secret + "&server=wss://collab.example.test/ws",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&token=",
      "draftroom://open#room=r1&&server=wss://collab.example.test/ws",
      "draftroom://open#room=bad%20room!&server=wss://collab.example.test/ws",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&page=bad%ZZid",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&page=bad%2",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&page=bad%00id",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&node=bad%0Aid",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&page=%E0%A4%A",
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&token=" +
        "a".repeat(MAX_DESKTOP_LINK_LENGTH),
      "draftroom://open#room=r1&server=wss://collab.example.test/ws\n",
    ];

    for (const link of invalidCases) {
      const result = parseDesktopLink(link);
      expect(Result.isFailure(result)).toBe(true);

      if (Result.isFailure(result)) {
        expect(result.failure.message.length).toBeGreaterThan(0);
        expect(result.failure.message).not.toContain(secret);
      }
    }

    const insecure = parseDesktopLink(
      "draftroom://open#room=r1&server=ws://collab.example.test/ws",
    );

    expect(Result.isFailure(insecure)).toBe(true);

    if (Result.isFailure(insecure)) {
      expect(insecure.failure.code).toBe("InsecureServer");
    }

    const tooLong = parseDesktopLink(
      "draftroom://open#room=r1&server=wss://collab.example.test/ws&token=" + "x".repeat(5000),
    );

    expect(Result.isFailure(tooLong)).toBe(true);

    if (Result.isFailure(tooLong)) {
      expect(tooLong.failure.code).toBe("TooLong");
    }
  });
});
