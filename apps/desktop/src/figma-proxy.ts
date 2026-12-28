import type { IncomingMessage, ServerResponse } from "node:http";
import { Option, Predicate, Redacted, Schema } from "effect";
import type { FigmaTokenStore } from "./figma-token.ts";

/** Same-origin desktop endpoint that proxies Figma file image manifest requests without widening page CSP. */
export const figmaImagesPath = "/api/figma-images";

/** Tells whether the keyring took the token of a request that asked to remember it. */
const tokenSavedHeader = "X-Figma-Token-Saved";

/** Same-origin authenticated desktop endpoint for protected Figma token status and removal. */
export const figmaTokenPath = "/api/figma-token";

const FIGMA_API_ORIGIN = "https://api.figma.com";

const maxRequestBodyBytes = 4 * 1024;

const maxResponseBodyBytes = 2 * 1024 * 1024;

const requestTimeoutMs = 10_000;

const FileKey = Schema.NonEmptyString.check(
  Schema.makeFilter((value) => /^[A-Za-z0-9_-]{1,128}$/.test(value)),
);

const decodeBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      fileKey: FileKey,
      rememberToken: Schema.optionalKey(Schema.Boolean),
      useSavedToken: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  { onExcessProperty: "error" },
);

/** Fetch implementation injectable in unit and desktop tests without hitting api.figma.com. */
export type FigmaProxyFetch = (input: string, init?: RequestInit) => Promise<Response>;

type FigmaProxyOptions = {
  readonly fetchImpl?: FigmaProxyFetch;
  readonly apiOrigin?: string;
  readonly tokenStore?: FigmaTokenStore;
  readonly authorize?: (req: IncomingMessage) => boolean;
};

function sameOriginCaller(req: IncomingMessage, requireOrigin = true): boolean {
  const host = req.headers.host;
  const origin = req.headers.origin;
  const secFetchSite = req.headers["sec-fetch-site"];

  if (host === undefined) return false;

  if (origin === undefined) {
    if (requireOrigin) return false;
  } else if (origin !== "http://" + host && origin !== "https://" + host) {
    return false;
  }

  if (secFetchSite !== undefined && secFetchSite !== "same-origin") return false;

  return true;
}

function applySecurityHeaders(res: ServerResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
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

function resolveApiOrigin(rawOrigin: string | undefined): string {
  if (rawOrigin === undefined || rawOrigin.trim() === "") return FIGMA_API_ORIGIN;

  try {
    return new URL(rawOrigin).origin;
  } catch {
    return FIGMA_API_ORIGIN;
  }
}

async function tokenStatus(tokenStore: FigmaTokenStore | undefined) {
  if (tokenStore === undefined) return { available: false, saved: false };
  const available = await tokenStore.isAvailable();
  const saved = await tokenStore.saved();
  const unreadable = saved && (await tokenStore.read()) === undefined;

  return { available, saved, ...(unreadable && { unreadable }) };
}

/** Answer a request whose handler failed, so that the page does not wait forever. */
function answerFailure(res: ServerResponse) {
  if (!res.headersSent)
    res.writeHead(500, { "Content-Type": "application/json" }).end('{"code":"Failed"}');
}

/**
 * Create a same-origin authenticated desktop HTTP handler for `/api/figma-token`.
 * Reports whether OS protected storage is available and whether a token is saved or damaged, and
 * deletes the saved token on `DELETE`. A failed delete is an error that says it is still saved. Never discloses the token value.
 */
export function createFigmaTokenHandler(options: {
  readonly tokenStore?: FigmaTokenStore;
  readonly authorize: (req: IncomingMessage) => boolean;
}) {
  const { tokenStore, authorize } = options;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "GET") {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(await tokenStatus(tokenStore)));

      return;
    }

    if (req.method === "DELETE") {
      const removed = await (tokenStore?.remove() ?? Promise.resolve()).then(
        () => true,
        () => false,
      );

      res
        .writeHead(removed ? 200 : 500, { "Content-Type": "application/json" })
        .end(JSON.stringify(await tokenStatus(tokenStore)));

      return;
    }

    res.writeHead(405, { Allow: "GET, DELETE" }).end();
  }

  return (req: IncomingMessage, res: ServerResponse): void => {
    applySecurityHeaders(res);

    if (!sameOriginCaller(req, req.method !== "GET")) {
      res.writeHead(403, { "Content-Type": "application/json" }).end('{"code":"Forbidden"}');

      return;
    }

    if (!authorize(req)) {
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"code":"Unauthorized"}');

      return;
    }

    handle(req, res).catch(() => answerFailure(res));
  };
}

/**
 * Create a same-origin desktop HTTP handler for `/api/figma-images`.
 * Forwards `X-Figma-Token` strictly to `<apiOrigin>/v1/files/<fileKey>/images`.
 * Only persists the token in OS protected storage when explicitly requested by an authenticated
 * desktop session with `rememberToken: true` and only after Figma accepts the request.
 */
export function createFigmaImagesHandler(options?: FigmaProxyFetch | FigmaProxyOptions) {
  const resolved: FigmaProxyOptions = Predicate.isFunction(options)
    ? { fetchImpl: options }
    : (options ?? {});

  const fetchImpl = resolved.fetchImpl ?? globalThis.fetch;
  const apiOrigin = resolveApiOrigin(resolved.apiOrigin);
  const { tokenStore, authorize } = resolved;

  async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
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

    const { fileKey, rememberToken = false, useSavedToken = false } = parsed.value;
    const explicitToken = extractToken(req);

    if (rememberToken || useSavedToken) {
      if (authorize === undefined || !authorize(req)) {
        res.writeHead(401, { "Content-Type": "application/json" }).end('{"code":"Unauthorized"}');

        return;
      }
    }

    const token =
      explicitToken ??
      (useSavedToken && tokenStore !== undefined ? await tokenStore.read() : undefined);

    if (token === undefined) {
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"code":"MissingToken"}');

      return;
    }

    const apiUrl = new URL("/v1/files/" + encodeURIComponent(fileKey) + "/images", apiOrigin);

    if (apiUrl.origin !== apiOrigin) {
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

      if (rememberToken && explicitToken !== undefined && upstream.ok)
        res.setHeader(
          tokenSavedHeader,
          String((await tokenStore?.write(explicitToken).catch(() => false)) ?? false),
        );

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
    applySecurityHeaders(res);

    if (!sameOriginCaller(req, req.method !== "GET")) {
      res.writeHead(403, { "Content-Type": "application/json" }).end('{"code":"Forbidden"}');

      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();

      return;
    }

    handlePost(req, res).catch(() => answerFailure(res));
  };
}
