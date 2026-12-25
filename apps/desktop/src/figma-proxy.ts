import type { IncomingMessage, ServerResponse } from "node:http";
import { Option, Predicate, Redacted, Schema } from "effect";

/** Same-origin desktop endpoint that proxies Figma file image manifest requests without widening page CSP. */
export const figmaImagesPath = "/api/figma-images";

const FIGMA_API_ORIGIN = "https://api.figma.com";

const maxRequestBodyBytes = 4 * 1024;

const maxResponseBodyBytes = 2 * 1024 * 1024;

const requestTimeoutMs = 10_000;

const FileKey = Schema.NonEmptyString.check(
  Schema.makeFilter((value) => /^[A-Za-z0-9_-]{1,128}$/.test(value)),
);

const decodeBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ fileKey: FileKey })),
  { onExcessProperty: "error" },
);

/** Fetch implementation injectable in unit and desktop tests without hitting api.figma.com. */
export type FigmaProxyFetch = (input: string, init?: RequestInit) => Promise<Response>;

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
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;

    req.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;

      if (size > maxRequestBodyBytes) {
        req.destroy();
        done(undefined);

        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => done(Buffer.concat(chunks, size).toString("utf8")));
    req.on("error", () => done(undefined));
  });
}

function extractToken(req: IncomingMessage): Redacted.Redacted | undefined {
  const raw = req.headers["x-figma-token"];

  if (!Predicate.isString(raw)) return undefined;
  const trimmed = raw.trim();

  return trimmed.length > 0 ? Redacted.make(trimmed) : undefined;
}

/**
 * Create a same-origin desktop HTTP handler for `/api/figma-images`.
 * Forwards `X-Figma-Token` strictly to `https://api.figma.com/v1/files/<fileKey>/images`
 * and never stores, caches, logs, or echoes the token.
 */
export function createFigmaImagesHandler(fetchImpl: FigmaProxyFetch = globalThis.fetch) {
  async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const token = extractToken(req);

    if (token === undefined) {
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"code":"MissingToken"}');

      return;
    }

    const rawBody = await readJsonBody(req);

    if (rawBody === undefined) {
      res.writeHead(400, { "Content-Type": "application/json" }).end('{"code":"InvalidFileKey"}');

      return;
    }

    const parsed = decodeBody(rawBody);

    if (Option.isNone(parsed)) {
      res.writeHead(400, { "Content-Type": "application/json" }).end('{"code":"InvalidFileKey"}');

      return;
    }

    const apiUrl = new URL(
      "/v1/files/" + encodeURIComponent(parsed.value.fileKey) + "/images",
      FIGMA_API_ORIGIN,
    );

    if (apiUrl.origin !== FIGMA_API_ORIGIN) {
      res.writeHead(400, { "Content-Type": "application/json" }).end('{"code":"InvalidFileKey"}');

      return;
    }

    try {
      const upstream = await fetchImpl(apiUrl.toString(), {
        method: "GET",
        headers: { "X-Figma-Token": Redacted.value(token) },
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });

      const body = await upstream.arrayBuffer();

      if (body.byteLength > maxResponseBodyBytes) {
        res.writeHead(502, { "Content-Type": "application/json" }).end('{"code":"UpstreamError"}');

        return;
      }

      if (!res.headersSent) {
        res
          .writeHead(upstream.status, {
            "Content-Type": upstream.headers.get("content-type") ?? "application/json",
            "Content-Length": String(body.byteLength),
          })
          .end(Buffer.from(body));
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" }).end('{"code":"UpstreamError"}');
      }
    }
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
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
