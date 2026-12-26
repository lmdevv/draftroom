import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Effect, Option, Predicate, Schema } from "effect";
import type { Plugin } from "vite";

/** Same-origin endpoint path used as fallback for remote images without CORS headers. */
export const remoteImagePath = "/api/fetch-image";

/** Maximum accepted image payload size in bytes (10 MiB). */
const defaultMaxBytes = 10 * 1024 * 1024;

/** Maximum end-to-end fetch duration in milliseconds across redirects and body streaming. */
const defaultTimeoutMs = 8_000;

/** Maximum number of HTTP redirects followed for one image fetch. */
const defaultMaxRedirects = 5;

const maxRequestBodyBytes = 8 * 1024;

const allowedMimeTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

const heicFtypBrands = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

type AddressGuard = (address: string, family: 4 | 6) => boolean;

type DnsRecord = {
  readonly address: string;
  readonly family: 4 | 6;
};

type DnsLookup = (hostname: string) => Promise<readonly DnsRecord[]>;

/** Injectable SSRF and streaming options for the `/api/fetch-image` handler. */
export type RemoteImageOptions = {
  readonly addressGuard?: AddressGuard;
  readonly lookup?: DnsLookup;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
};

/** Typed failure modes for the host remote image fetch endpoint. */
export class RemoteImageError extends Schema.TaggedError<
  RemoteImageError,
  { readonly brand: unique symbol }
>()("RemoteImageError", {
  code: Schema.Literals([
    "InvalidUrl",
    "BlockedAddress",
    "TooManyRedirects",
    "InvalidContentType",
    "TooLarge",
    "Timeout",
    "UpstreamError",
  ]),
}) {}

/** Successfully fetched and magic-byte validated remote raster image. */
export type RemoteImageResponse = {
  readonly contentType: string;
  readonly bytes: Uint8Array;
};

function parseIpv4Octets(address: string): readonly [number, number, number, number] | undefined {
  const parts = address.split(".");

  if (parts.length !== 4) return undefined;
  const octets: number[] = [];

  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return undefined;
    const value = Number.parseInt(part, 10);

    if (value < 0 || value > 255) return undefined;
    octets.push(value);
  }

  const [a, b, c, d] = octets;

  return a !== undefined && b !== undefined && c !== undefined && d !== undefined
    ? [a, b, c, d]
    : undefined;
}

function isPublicIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return false; // 0.0.0.0/8 unspecified / current network

  if (a === 10) return false; // 10.0.0.0/8 private (RFC 1918)

  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 CGNAT (RFC 6598)

  if (a === 127) return false; // 127.0.0.0/8 loopback

  if (a === 169 && b === 254) return false; // 169.254.0.0/16 link-local & cloud metadata

  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 private (RFC 1918)

  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0.0/24 IETF protocol

  if (a === 192 && b === 0 && c === 2) return false; // 192.0.2.0/24 TEST-NET-1

  if (a === 192 && b === 88 && c === 99) return false; // 192.88.99.0/24 6to4 relay

  if (a === 192 && b === 168) return false; // 192.168.0.0/16 private (RFC 1918)

  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15 benchmarking

  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24 TEST-NET-2

  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24 TEST-NET-3

  if (a >= 224) return false; // 224.0.0.0/4 multicast and 240.0.0.0/4 reserved/broadcast

  return true;
}

function parseHexSegment(segment: string): number | undefined {
  if (!/^[0-9a-f]{1,4}$/.test(segment)) return undefined;

  return Number.parseInt(segment, 16);
}

function parseIpv6Groups(address: string): readonly number[] | undefined {
  if (address.includes("%")) return undefined;

  let normalized = address.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");

  if (lastColon >= 0 && normalized.slice(lastColon + 1).includes(".")) {
    const octets = parseIpv4Octets(normalized.slice(lastColon + 1));

    if (octets === undefined) return undefined;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = normalized.slice(0, lastColon + 1) + hi + ":" + lo;
  }

  const halves = normalized.split("::");

  if (halves.length > 2) return undefined;
  const left = halves[0] === "" || halves[0] === undefined ? [] : halves[0].split(":");
  const right = halves[1] === "" || halves[1] === undefined ? [] : halves[1].split(":");

  const head: number[] = [];

  for (const part of left) {
    const value = parseHexSegment(part);

    if (value === undefined) return undefined;
    head.push(value);
  }

  const tail: number[] = [];

  for (const part of right) {
    const value = parseHexSegment(part);

    if (value === undefined) return undefined;
    tail.push(value);
  }

  if (halves.length === 1) return head.length === 8 ? head : undefined;
  const missing = 8 - head.length - tail.length;

  if (missing < 1) return undefined;

  return [...head, ...Array.from({ length: missing }, () => 0), ...tail];
}

function isPublicIpv6Groups(groups: readonly number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  if (
    g0 === undefined ||
    g1 === undefined ||
    g2 === undefined ||
    g3 === undefined ||
    g4 === undefined ||
    g5 === undefined ||
    g6 === undefined ||
    g7 === undefined
  )
    return false;

  // ::/128 unspecified and ::1/128 loopback
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    if (g6 === 0 && (g7 === 0 || g7 === 1)) return false;

    // ::/96 IPv4-compatible IPv6
    return isPublicIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
  }

  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff)
    return isPublicIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);

  // ::ffff:0:0:0/96 IPv4-translated IPv6
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0)
    return isPublicIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);

  // 64:ff9b::/96 NAT64 well-known prefix
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    return isPublicIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);

  // 64:ff9b:1::/48 NAT64 local-use prefix
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return false;

  // 100::/64 discard-only
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false;

  // 2001::/32 Teredo, 2001:2::/48 benchmarking, 2001:db8::/32 documentation
  if (g0 === 0x2001 && (g1 === 0 || (g1 === 0x0002 && g2 === 0) || g1 === 0x0db8)) return false;

  // 2002::/16 6to4
  if (g0 === 0x2002) return false;

  // fc00::/7 unique-local
  if ((g0 & 0xfe00) === 0xfc00) return false;

  // fe80::/10 link-local and fec0::/10 deprecated site-local
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return false;

  // ff00::/8 multicast
  if ((g0 & 0xff00) === 0xff00) return false;

  return true;
}

/**
 * Return true only for globally routable unicast IPv4/IPv6 addresses.
 * Refuses private, loopback, link-local, unique-local, multicast, unspecified,
 * documentation, CGNAT, and IPv4-embedded IPv6 addresses pointing to non-public ranges.
 */
export function isPublicIpAddress(address: string): boolean {
  if (address.includes("%")) return false;
  const family = isIP(address);

  if (family === 4) {
    const octets = parseIpv4Octets(address);

    return octets !== undefined && isPublicIpv4Octets(octets[0], octets[1], octets[2], octets[3]);
  }

  if (family === 6) {
    const groups = parseIpv6Groups(address);

    return groups !== undefined && isPublicIpv6Groups(groups);
  }

  return false;
}

function stripBrackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function parseTargetUrl(raw: string): URL | undefined {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;

  if (url.username !== "" || url.password !== "" || url.hostname === "") return undefined;

  return url;
}

function detectImageMime(bytes: Uint8Array): string | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return "image/png";

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";

  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return "image/gif";

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";

  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxSize = view.getUint32(0, false);

    if (boxSize >= 12 && boxSize <= Math.min(bytes.length, 512)) {
      const readBrand = (offset: number) =>
        String.fromCharCode(
          bytes[offset] ?? 0,
          bytes[offset + 1] ?? 0,
          bytes[offset + 2] ?? 0,
          bytes[offset + 3] ?? 0,
        );

      const brands = [readBrand(8)];

      for (let offset = 16; offset + 4 <= boxSize; offset += 4) brands.push(readBrand(offset));

      let hasMif = false;

      for (const brand of brands) {
        if (!heicFtypBrands.has(brand)) continue;

        if (brand === "mif1" || brand === "msf1") hasMif = true;
        else return "image/heic";
      }

      if (hasMif) return "image/heif";
    }
  }

  return undefined;
}

function defaultLookup(hostname: string): Promise<readonly DnsRecord[]> {
  return dnsLookup(hostname, { all: true, verbatim: true }).then((records) =>
    records.flatMap((entry) =>
      entry.family === 4 || entry.family === 6
        ? [{ address: entry.address, family: entry.family }]
        : [],
    ),
  );
}

type HopResult =
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "image"; readonly contentType: string; readonly bytes: Uint8Array };

function pinnedLookup(pinned: DnsRecord): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all === true) callback(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  };
}

function requestPinned(
  url: URL,
  pinned: DnsRecord,
  maxBytes: number,
  remainingMs: number,
): Promise<HopResult> {
  return new Promise((resolve, reject) => {
    if (remainingMs <= 0) {
      reject(new RemoteImageError({ code: "Timeout" }));

      return;
    }

    const isHttps = url.protocol === "https:";
    const bareHost = stripBrackets(url.hostname);
    const port = url.port === "" ? (isHttps ? 443 : 80) : Number.parseInt(url.port, 10);
    const requestFn = isHttps ? httpsRequest : httpRequest;
    let settled = false;

    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
    };

    const requestOptions: HttpsRequestOptions = {
      protocol: url.protocol,
      hostname: bareHost,
      port,
      path: url.pathname + url.search,
      method: "GET",
      headers: {
        "User-Agent": "Draftroom",
        Accept: "image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif",
      },
      lookup: pinnedLookup(pinned),
    };

    if (isHttps && isIP(bareHost) === 0) requestOptions.servername = bareHost;

    const req = requestFn(requestOptions, (res) => {
      const status = res.statusCode ?? 0;

      if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
        const location = res.headers.location;
        res.destroy();

        if (!Predicate.isString(location) || location.trim() === "")
          finish(() => reject(new RemoteImageError({ code: "UpstreamError" })));
        else finish(() => resolve({ kind: "redirect", location }));

        return;
      }

      if (status < 200 || status >= 300) {
        res.destroy();
        finish(() => reject(new RemoteImageError({ code: "UpstreamError" })));

        return;
      }

      const header = res.headers["content-type"];
      const mime = Predicate.isString(header) ? header.split(";")[0]?.trim().toLowerCase() : "";

      if (mime === undefined || !allowedMimeTypes.has(mime)) {
        res.destroy();
        finish(() => reject(new RemoteImageError({ code: "InvalidContentType" })));

        return;
      }

      const contentLengthHeader = res.headers["content-length"];

      if (Predicate.isString(contentLengthHeader)) {
        const declared = Number.parseInt(contentLengthHeader, 10);

        if (Number.isFinite(declared) && declared > maxBytes) {
          res.destroy();
          finish(() => reject(new RemoteImageError({ code: "TooLarge" })));

          return;
        }
      }

      const chunks: Buffer[] = [];
      let total = 0;

      res.on("data", (chunk: Buffer) => {
        total += chunk.byteLength;

        if (total > maxBytes) {
          res.destroy();
          req.destroy();
          finish(() => reject(new RemoteImageError({ code: "TooLarge" })));

          return;
        }

        chunks.push(chunk);
      });

      res.on("end", () => {
        const buffer = Buffer.concat(chunks, total);
        const detected = detectImageMime(buffer);

        if (detected === undefined) {
          finish(() => reject(new RemoteImageError({ code: "InvalidContentType" })));

          return;
        }

        finish(() => resolve({ kind: "image", contentType: detected, bytes: buffer }));
      });

      res.on("error", () => {
        finish(() => reject(new RemoteImageError({ code: "UpstreamError" })));
      });
    });

    const timer = setTimeout(() => {
      req.destroy();
      finish(() => reject(new RemoteImageError({ code: "Timeout" })));
    }, remainingMs);

    req.on("error", () => {
      finish(() => reject(new RemoteImageError({ code: "UpstreamError" })));
    });

    req.end();
  });
}

function resolveRedirectTarget(location: string, base: URL): URL | undefined {
  try {
    return parseTargetUrl(new URL(location, base).href);
  } catch {
    return undefined;
  }
}

/**
 * Fetch a remote raster image with SSRF defenses:
 * http/https only, DNS resolution checked against `addressGuard` (refusing private/loopback/
 * link-local/unique-local by default), pinned IP socket connection, redirect re-validation,
 * no cookies, strict image content-type and magic-byte validation, and size/time bounds.
 */
export const fetchRemoteImage = Effect.fn("remoteImage.fetch")(function* (
  rawUrl: string,
  options: RemoteImageOptions = {},
): Effect.fn.Return<RemoteImageResponse, RemoteImageError> {
  const guard: AddressGuard = options.addressGuard ?? ((address) => isPublicIpAddress(address));
  const resolveDns: DnsLookup = options.lookup ?? defaultLookup;
  const maxBytes = options.maxBytes ?? defaultMaxBytes;
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
  const maxRedirects = options.maxRedirects ?? defaultMaxRedirects;
  const deadline = Date.now() + timeoutMs;

  let current = parseTargetUrl(rawUrl);

  if (current === undefined) return yield* new RemoteImageError({ code: "InvalidUrl" });

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const bareHost = stripBrackets(current.hostname);
    const literalFamily = isIP(bareHost);

    const records: readonly DnsRecord[] =
      literalFamily === 4 || literalFamily === 6
        ? [{ address: bareHost, family: literalFamily }]
        : yield* Effect.tryPromise({
            try: () => resolveDns(bareHost),
            catch: () => new RemoteImageError({ code: "UpstreamError" }),
          });

    if (records.length === 0) return yield* new RemoteImageError({ code: "UpstreamError" });

    for (const record of records) {
      if (!guard(record.address, record.family))
        return yield* new RemoteImageError({ code: "BlockedAddress" });
    }

    const pinned = records[0];

    if (pinned === undefined) return yield* new RemoteImageError({ code: "UpstreamError" });

    const remaining = deadline - Date.now();
    const targetUrl = current;

    const outcome = yield* Effect.tryPromise({
      try: () => requestPinned(targetUrl, pinned, maxBytes, remaining),
      catch: (error) =>
        Schema.is(RemoteImageError)(error)
          ? error
          : new RemoteImageError({ code: "UpstreamError" }),
    });

    if (outcome.kind === "image") return { contentType: outcome.contentType, bytes: outcome.bytes };

    if (hop === maxRedirects) return yield* new RemoteImageError({ code: "TooManyRedirects" });

    current = resolveRedirectTarget(outcome.location, current);

    if (current === undefined) return yield* new RemoteImageError({ code: "InvalidUrl" });
  }

  return yield* new RemoteImageError({ code: "TooManyRedirects" });
});

const FetchBody = Schema.fromJsonString(Schema.Struct({ url: Schema.NonEmptyString }));

const decodeFetchBody = Schema.decodeUnknownOption(FetchBody, { onExcessProperty: "error" });

function sameOriginCaller(req: IncomingMessage): boolean {
  const host = req.headers.host;
  const origin = req.headers.origin;
  const secFetchSite = req.headers["sec-fetch-site"];

  if (host === undefined || origin === undefined) return false;

  if (origin !== "http://" + host && origin !== "https://" + host) return false;

  if (secFetchSite !== undefined && secFetchSite !== "same-origin") return false;

  return true;
}

function readJsonBody(req: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;

    req.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;

      if (size > maxRequestBodyBytes) {
        req.destroy();
        resolve(undefined);

        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks, size).toString("utf8")));
    req.on("error", () => resolve(undefined));
  });
}

function errorStatus(code: RemoteImageError["code"]): number {
  switch (code) {
    case "InvalidUrl":
      return 400;
    case "BlockedAddress":
      return 403;
    case "TooLarge":
      return 413;
    case "InvalidContentType":
      return 415;
    case "Timeout":
      return 504;
    case "TooManyRedirects":
    case "UpstreamError":
      return 502;
  }

  return code satisfies never;
}

/** Create a same-origin HTTP handler for `/api/fetch-image` with injectable SSRF options. */
export function createRemoteImageHandler(options: RemoteImageOptions = {}) {
  async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = await readJsonBody(req);

    if (raw === undefined) {
      res.writeHead(400, { "Content-Type": "application/json" }).end('{"code":"InvalidUrl"}');

      return;
    }

    const body = decodeFetchBody(raw);

    if (Option.isNone(body)) {
      res.writeHead(400, { "Content-Type": "application/json" }).end('{"code":"InvalidUrl"}');

      return;
    }

    await Effect.runPromise(
      fetchRemoteImage(body.value.url, options).pipe(
        Effect.match({
          onFailure: (error) => {
            if (!res.headersSent) {
              res
                .writeHead(errorStatus(error.code), { "Content-Type": "application/json" })
                .end(JSON.stringify({ code: error.code }));
            }
          },
          onSuccess: ({ contentType, bytes }) => {
            if (!res.headersSent) {
              res
                .writeHead(200, {
                  "Content-Type": contentType,
                  "Content-Length": String(bytes.byteLength),
                })
                .end(bytes);
            }
          },
        }),
      ),
    );
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");

    if (!sameOriginCaller(req)) {
      res.writeHead(403, { "Content-Type": "application/json" }).end('{"code":"Forbidden"}');

      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();

      return;
    }

    void handlePost(req, res);
  };
}

/** Mount the SSRF-hardened remote image fallback endpoint in the local Vite dev server. */
export function remoteImageProxy(options: RemoteImageOptions = {}): Plugin {
  const handle = createRemoteImageHandler(options);

  return {
    name: "draftroom-remote-image",
    apply: "serve",
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (req.url !== remoteImagePath) return next();
        handle(req, res);
      });
    },
  };
}
