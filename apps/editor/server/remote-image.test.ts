import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Effect, Predicate, Result } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syntheticGrid, writeHeif } from "../src/heic-fixture.ts";
import {
  createRemoteImageHandler,
  fetchRemoteImage,
  isPublicIpAddress,
  remoteImagePath,
} from "./remote-image.ts";

const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "base64",
);

function startServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || Predicate.isString(address)) {
        reject(new Error("Missing port"));

        return;
      }

      resolve({ server, port: address.port });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

describe("isPublicIpAddress SSRF address guard", () => {
  it.each([
    // IPv4 non-public ranges
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.254",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "169.254.0.1",
    "172.16.0.1",
    "172.31.255.254",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.0.1",
    "192.168.1.42",
    "198.18.0.1",
    "198.19.255.254",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6 non-public ranges
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "febf::1",
    "fec0::1",
    "ff02::1",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "2002:c0a8:0101::1",
    "64:ff9b::127.0.0.1",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    // IPv4-mapped and IPv4-compatible IPv6 targeting private/loopback/link-local
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:192.168.1.1",
    "::ffff:172.16.0.5",
    "::127.0.0.1",
    // Zone IDs and malformed strings
    "fe80::1%eth0",
    "not-an-ip",
    "",
  ])("refuses non-public address %s", (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });

  it.each([
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "2606:2800:220:1:248:1893:25c8:1946",
    "2606:4700:4700::1111",
    "::ffff:93.184.216.34",
  ])("allows globally routable public address %s", (address) => {
    expect(isPublicIpAddress(address)).toBe(true);
  });
});

describe("fetchRemoteImage and same-origin HTTP handler", () => {
  let upstream: Server;
  let upstreamPort: number;
  let proxy: Server;
  let proxyPort: number;
  const receivedHeaders: IncomingMessage["headers"][] = [];

  beforeAll(async () => {
    const started = await startServer((req, res) => {
      receivedHeaders.push(req.headers);

      if (req.url === "/ok.png") {
        res.writeHead(200, { "Content-Type": "image/png" }).end(samplePng);

        return;
      }

      if (req.url === "/photo.heic") {
        res.writeHead(200, { "Content-Type": "image/heic" }).end(writeHeif(syntheticGrid));

        return;
      }

      if (req.url === "/redirect-ok") {
        res.writeHead(302, { Location: "/ok.png" }).end();

        return;
      }

      if (req.url === "/redirect-private") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" }).end();

        return;
      }

      if (req.url === "/redirect-loop") {
        res.writeHead(302, { Location: "/redirect-loop" }).end();

        return;
      }

      if (req.url === "/html") {
        res.writeHead(200, { "Content-Type": "text/html" }).end("<html>not an image</html>");

        return;
      }

      if (req.url === "/spoofed.png") {
        res.writeHead(200, { "Content-Type": "image/png" }).end("<html>spoofed</html>");

        return;
      }

      if (req.url === "/huge.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.write(samplePng);
        res.write(Buffer.alloc(4096, 0x41));
        res.end();

        return;
      }

      if (req.url === "/forbidden.png") {
        res.writeHead(403).end();

        return;
      }

      if (req.url === "/slow.png") {
        setTimeout(() => {
          if (!res.destroyed) res.writeHead(200, { "Content-Type": "image/png" }).end(samplePng);
        }, 500);

        return;
      }

      res.writeHead(404).end();
    });

    upstream = started.server;
    upstreamPort = started.port;

    const handler = createRemoteImageHandler({
      addressGuard: (ip) => ip === "127.0.0.1",
      maxBytes: 1024,
      timeoutMs: 300,
    });

    const proxyStarted = await startServer((req, res) => {
      if (req.url === remoteImagePath) {
        handler(req, res);

        return;
      }

      res.writeHead(404).end();
    });

    proxy = proxyStarted.server;
    proxyPort = proxyStarted.port;
  });

  afterAll(async () => {
    await closeServer(proxy);
    await closeServer(upstream);
  });

  it("refuses loopback by default, allows pinned lookup with injectable guard, and re-checks redirects", async () => {
    const blockedDefault = await Effect.runPromise(
      Effect.result(fetchRemoteImage("http://127.0.0.1:" + String(upstreamPort) + "/ok.png")),
    );

    expect(Result.isFailure(blockedDefault)).toBe(true);

    if (Result.isFailure(blockedDefault))
      expect(blockedDefault.failure.code).toBe("BlockedAddress");

    // Non-http schemes and credentials are rejected
    const badUrls = [
      "file:///etc/passwd",
      "data:image/png;base64,AAA",
      "ftp://example.com/a.png",
      "http://user:pass@127.0.0.1:" + String(upstreamPort) + "/ok.png",
    ];

    const badOutcomes = await Promise.all(
      badUrls.map((bad) =>
        Effect.runPromise(Effect.result(fetchRemoteImage(bad, { addressGuard: () => true }))),
      ),
    );

    for (const outcome of badOutcomes) {
      expect(Result.isFailure(outcome)).toBe(true);

      if (Result.isFailure(outcome)) expect(outcome.failure.code).toBe("InvalidUrl");
    }

    // Injectable lookup pins the verified IP and follows safe redirects
    let lookups = 0;

    const fetched = await Effect.runPromise(
      fetchRemoteImage("http://test-image.example:" + String(upstreamPort) + "/redirect-ok", {
        addressGuard: (ip) => ip === "127.0.0.1",
        lookup: async () => {
          lookups += 1;

          return [{ address: "127.0.0.1", family: 4 }];
        },
      }),
    );

    expect(lookups).toBe(2);
    expect(fetched.contentType).toBe("image/png");
    expect(Buffer.from(fetched.bytes).equals(samplePng)).toBe(true);
    expect(receivedHeaders.at(-1)?.cookie).toBeUndefined();
    expect(receivedHeaders.at(-1)?.referer).toBeUndefined();

    // Redirect to a private/link-local address is re-checked and refused
    const redirectBlocked = await Effect.runPromise(
      Effect.result(
        fetchRemoteImage("http://127.0.0.1:" + String(upstreamPort) + "/redirect-private", {
          addressGuard: (ip) => ip === "127.0.0.1",
        }),
      ),
    );

    expect(Result.isFailure(redirectBlocked)).toBe(true);

    if (Result.isFailure(redirectBlocked))
      expect(redirectBlocked.failure.code).toBe("BlockedAddress");

    // Redirect loops fail with TooManyRedirects
    const loop = await Effect.runPromise(
      Effect.result(
        fetchRemoteImage("http://127.0.0.1:" + String(upstreamPort) + "/redirect-loop", {
          addressGuard: (ip) => ip === "127.0.0.1",
          maxRedirects: 2,
        }),
      ),
    );

    expect(Result.isFailure(loop)).toBe(true);

    if (Result.isFailure(loop)) expect(loop.failure.code).toBe("TooManyRedirects");

    // Reject if ANY DNS record returned is non-public
    const mixedDns = await Effect.runPromise(
      Effect.result(
        fetchRemoteImage("http://dual.example:" + String(upstreamPort) + "/ok.png", {
          lookup: async () => [
            { address: "93.184.216.34", family: 4 },
            { address: "127.0.0.1", family: 4 },
          ],
        }),
      ),
    );

    expect(Result.isFailure(mixedDns)).toBe(true);

    if (Result.isFailure(mixedDns)) expect(mixedDns.failure.code).toBe("BlockedAddress");
  });

  it("passes a HEIC photo through unchanged", async () => {
    const origin = "http://127.0.0.1:" + String(proxyPort);

    const response = await fetch(origin + remoteImagePath, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + "/photo.heic" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/heic");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(writeHeif(syntheticGrid));
  });

  it("closes the connection when a rejected response keeps streaming", async () => {
    const closed = Promise.withResolvers<void>();

    const { server, port } = await startServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      const timer = setInterval(() => res.write("x".repeat(1024)), 5);
      res.on("close", () => {
        clearInterval(timer);
        closed.resolve();
      });
    });

    try {
      const result = await Effect.runPromise(
        Effect.result(
          fetchRemoteImage("http://127.0.0.1:" + String(port) + "/", { addressGuard: () => true }),
        ),
      );

      expect(Result.isFailure(result) && result.failure.code).toBe("InvalidContentType");
      await closed.promise;
    } finally {
      await closeServer(server);
    }
  });

  it("enforces image content-type, magic bytes, size limit, timeout and same-origin caller checks", async () => {
    const base = "http://127.0.0.1:" + String(proxyPort) + remoteImagePath;
    const origin = "http://127.0.0.1:" + String(proxyPort);

    // Cross-origin and missing Origin callers are rejected with 403
    const noOrigin = await fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + "/ok.png" }),
    });

    expect(noOrigin.status).toBe(403);

    const crossOrigin = await fetch(base, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + "/ok.png" }),
    });

    expect(crossOrigin.status).toBe(403);

    const crossSite = await fetch(base, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + "/ok.png" }),
    });

    expect(crossSite.status).toBe(403);

    // Same-origin POST succeeds and forwards no cookies
    const ok = await fetch(base, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        Cookie: "session=secret",
      },
      body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + "/ok.png" }),
    });

    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await ok.arrayBuffer()).equals(samplePng)).toBe(true);
    expect(receivedHeaders.at(-1)?.cookie).toBeUndefined();

    // Rejects HTML, spoofed PNG, oversized body, and slow responses
    const post = (path: string) =>
      fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ url: "http://127.0.0.1:" + String(upstreamPort) + path }),
      });

    expect((await post("/html")).status).toBe(415);
    expect((await post("/spoofed.png")).status).toBe(415);
    expect((await post("/huge.png")).status).toBe(413);
    expect((await post("/slow.png")).status).toBe(504);

    const forbidden = await post("/forbidden.png");
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ code: "Forbidden" });

    const missing = await post("/missing.png");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ code: "NotFound" });
  });
});
