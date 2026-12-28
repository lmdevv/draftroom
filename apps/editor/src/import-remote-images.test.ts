import { describe, expect, it } from "vitest";
import { failedImagesText, isLocalOrPrivateUrl } from "./import-remote-images.ts";

describe("isLocalOrPrivateUrl", () => {
  it("recognizes loopback and private network URLs", () => {
    expect(isLocalOrPrivateUrl("http://127.0.0.1:8080/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://localhost:3000/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://dev.localhost/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://[::1]:5000/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://192.168.1.2/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://10.0.0.5/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("http://172.16.4.1/a.png")).toBe(true);
    expect(isLocalOrPrivateUrl("https://cdn.example.com/a.png")).toBe(false);
  });
});

describe("failedImagesText", () => {
  it("names count, reason, and local server guidance in one sentence", () => {
    const localSingle = failedImagesText([{ name: "Private", kind: "local-blocked" }]);
    expect(localSingle).toBe(
      "Could not load 1 image (Private) because its local server did not answer or does not allow access; start the server and let it send an Access-Control-Allow-Origin header, or upload the image file.",
    );

    const sitePlural = failedImagesText([
      { name: "Hero", kind: "site-blocked" },
      { name: "Banner", kind: "site-blocked" },
    ]);

    expect(sitePlural).toBe(
      "Could not load 2 images (Hero, Banner) because their sites forbid cross-origin access.",
    );

    const mixed = failedImagesText([
      { name: "Broken", kind: "not-found" },
      { name: "Private", kind: "local-blocked" },
    ]);

    expect(mixed).toBe(
      "Could not load 2 images (Broken, Private) because 1 is on a local server that did not answer or does not allow access and 1 was not found; start the server and let it send an Access-Control-Allow-Origin header, or upload the image file.",
    );
  });
});
