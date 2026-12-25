import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { decodeCommandPayload, decodeOpenExternalPayload, navigationDecision } from "./ipc.ts";

describe("desktop IPC decoding", () => {
  it("accepts valid command payloads and rejects unknown commands or excess keys", async () => {
    const valid = await Effect.runPromise(decodeCommandPayload({ command: "Save" }));
    expect(valid).toEqual({ command: "Save" });

    const invalidInputs = [
      null,
      undefined,
      "Save",
      {},
      { command: "DeleteEverything" },
      { command: "Save", extra: true },
    ];

    const exits = await Promise.all(
      invalidInputs.map((invalid) => Effect.runPromiseExit(decodeCommandPayload(invalid))),
    );

    for (const exit of exits) expect(Exit.isFailure(exit)).toBe(true);
  });

  it("accepts valid open-external payloads and rejects empty or malformed payloads", async () => {
    const valid = await Effect.runPromise(
      decodeOpenExternalPayload({ url: "https://example.com/docs" }),
    );

    expect(valid).toEqual({ url: "https://example.com/docs" });

    const invalidInputs = [
      null,
      {},
      { url: "" },
      { url: 42 },
      { url: "https://example.com", extra: 1 },
    ];

    const exits = await Promise.all(
      invalidInputs.map((invalid) => Effect.runPromiseExit(decodeOpenExternalPayload(invalid))),
    );

    for (const exit of exits) expect(Exit.isFailure(exit)).toBe(true);
  });
});

describe("navigationDecision", () => {
  const appOrigin = "http://127.0.0.1:41234";

  it("allows only exact same-origin http URLs", () => {
    expect(navigationDecision("http://127.0.0.1:41234/", appOrigin)).toBe("allow");
    expect(navigationDecision("http://127.0.0.1:41234/?tab=1#secret", appOrigin)).toBe("allow");
  });

  it("routes external http and https URLs to the OS browser", () => {
    expect(navigationDecision("https://example.com/path", appOrigin)).toBe("external");
    expect(navigationDecision("http://127.0.0.1:9999/", appOrigin)).toBe("external");
    expect(navigationDecision("http://127.0.0.1.evil.example/", appOrigin)).toBe("external");
    expect(navigationDecision("https://127.0.0.1:41234/", appOrigin)).toBe("external");
  });

  it("denies non-web schemes and malformed URLs", () => {
    expect(navigationDecision("file:///etc/passwd", appOrigin)).toBe("deny");
    expect(navigationDecision("javascript:alert(1)", appOrigin)).toBe("deny");
    expect(navigationDecision("data:text/html,<script>alert(1)</script>", appOrigin)).toBe("deny");
    expect(navigationDecision("about:blank", appOrigin)).toBe("deny");
    expect(navigationDecision("http://127.0.0.1:41234.evil.example/", appOrigin)).toBe("deny");
    expect(navigationDecision("not a url", appOrigin)).toBe("deny");
  });
});
