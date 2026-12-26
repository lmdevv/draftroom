import { describe, expect, it } from "vitest";
import {
  buildDesktopCsp,
  CollabHttpOrigin,
  parseCollabServerOrigin,
  parseCollabWsUrl,
} from "./collab-servers.ts";

describe("host collaboration server origin validation and CSP construction", () => {
  it("normalizes allowed loopback http/ws and remote https/wss origins", () => {
    expect(parseCollabServerOrigin("http://127.0.0.1:4176/api/rooms?x=1#frag")).toEqual({
      ok: true,
      httpOrigin: CollabHttpOrigin.make("http://127.0.0.1:4176"),
      wsOrigin: "ws://127.0.0.1:4176",
    });

    expect(parseCollabServerOrigin("ws://localhost:80/ws")).toEqual({
      ok: true,
      httpOrigin: CollabHttpOrigin.make("http://localhost"),
      wsOrigin: "ws://localhost",
    });

    expect(parseCollabServerOrigin("http://[::1]:4176")).toEqual({
      ok: true,
      httpOrigin: CollabHttpOrigin.make("http://[::1]:4176"),
      wsOrigin: "ws://[::1]:4176",
    });

    expect(parseCollabServerOrigin("https://Collab.Example.Test:443/path")).toEqual({
      ok: true,
      httpOrigin: CollabHttpOrigin.make("https://collab.example.test"),
      wsOrigin: "wss://collab.example.test",
    });

    expect(parseCollabServerOrigin("wss://collab.example.test:8443/ws")).toEqual({
      ok: true,
      httpOrigin: CollabHttpOrigin.make("https://collab.example.test:8443"),
      wsOrigin: "wss://collab.example.test:8443",
    });
  });

  it("rejects remote plaintext http/ws, wildcards, credentials, non-web schemes, and CSP injection", () => {
    expect(parseCollabServerOrigin("http://collab.example.test:4176")).toMatchObject({
      ok: false,
      reason: "insecure",
    });

    expect(parseCollabServerOrigin("ws://collab.example.test/ws")).toMatchObject({
      ok: false,
      reason: "insecure",
    });

    expect(parseCollabServerOrigin("http://192.168.1.10:4176")).toMatchObject({
      ok: false,
      reason: "insecure",
    });

    for (const invalid of [
      "",
      "   ",
      "not a url",
      "https://*.example.test",
      "https://user:pass@collab.example.test",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/plain,hello",
      "http://127.0.0.1:4176; script-src 'unsafe-inline'",
    ]) {
      expect(parseCollabServerOrigin(invalid)).toMatchObject({
        ok: false,
        reason: "invalid",
      });
    }
  });

  it("validates WebSocket URLs strictly against the approved HTTP origin without query or hash", () => {
    const httpOrigin = CollabHttpOrigin.make("http://127.0.0.1:4176");
    expect(parseCollabWsUrl("ws://127.0.0.1:4176/ws", httpOrigin)).toBe("ws://127.0.0.1:4176/ws");
    expect(parseCollabWsUrl("ws://127.0.0.1:4176", httpOrigin)).toBe("ws://127.0.0.1:4176/ws");
    expect(parseCollabWsUrl("ws://127.0.0.1:9999/ws", httpOrigin)).toBeNull();
    expect(parseCollabWsUrl("http://127.0.0.1:4176/ws", httpOrigin)).toBeNull();
    expect(parseCollabWsUrl("ws://127.0.0.1:4176/ws?token=secret", httpOrigin)).toBeNull();
    expect(parseCollabWsUrl("ws://127.0.0.1:4176/ws#frag", httpOrigin)).toBeNull();
    expect(parseCollabWsUrl("ws://user:pass@127.0.0.1:4176/ws", httpOrigin)).toBeNull();
  });

  it("preserves baseline CSP without a room and appends only exact HTTP and WS origins when approved", () => {
    const baseline = buildDesktopCsp("127.0.0.1:41790");
    expect(baseline).toBe(
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://127.0.0.1:41790; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );

    const parsed = parseCollabServerOrigin("https://collab.example.test:8443");

    if (!parsed.ok) throw new Error("Expected valid origin");

    const widened = buildDesktopCsp("127.0.0.1:41790", parsed);
    expect(widened).toContain(
      "connect-src 'self' blob: data: https://fonts.googleapis.com https://fonts.gstatic.com ws://127.0.0.1:41790 https://collab.example.test:8443 wss://collab.example.test:8443;",
    );
    expect(widened).not.toContain("*");
  });
});
