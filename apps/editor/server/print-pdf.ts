import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Predicate, Schema } from "effect";
import type { Plugin } from "vite";
import { IpcPrintPdfPayload, type IpcPrintPdfPage } from "../src/desktop-protocol.ts";
import { mergeVectorPdfPages } from "../src/pdf-pages.ts";

const decodeBody = Schema.decodeUnknownEffect(Schema.fromJsonString(IpcPrintPdfPayload), {
  onExcessProperty: "error",
});

const maxBodyBytes = 64 * 1024 * 1024;

const idleTimeoutMs = 15_000;

const chromiumArgs = ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"];

const nixosChromiumPath = "/run/current-system/sw/bin/chromium";

class BodyTooLarge extends Schema.TaggedError<BodyTooLarge, { readonly brand: unique symbol }>()(
  "BodyTooLarge",
  {},
) {}

class ReadFailure extends Schema.TaggedError<ReadFailure, { readonly brand: unique symbol }>()(
  "ReadFailure",
  {},
) {}

class DevPrintError extends Schema.TaggedError<DevPrintError, { readonly brand: unique symbol }>()(
  "DevPrintError",
  {},
) {}

function local(req: IncomingMessage): boolean {
  const peer = req.socket.remoteAddress;
  const host = req.headers.host;

  return (
    (peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1") &&
    host !== undefined &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) &&
    (req.headers.origin === undefined || req.headers.origin === "http://" + host)
  );
}

function readRequestBody(req: IncomingMessage): Effect.Effect<string, BodyTooLarge | ReadFailure> {
  return Effect.callback((resume) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (effect: Effect.Effect<string, BodyTooLarge | ReadFailure>) => {
      if (settled) return;
      settled = true;
      resume(effect);
    };

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;

      if (total > maxBodyBytes) {
        finish(Effect.fail(new BodyTooLarge()));
        req.destroy();

        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => finish(Effect.succeed(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", () => finish(Effect.fail(new ReadFailure())));
  });
}

const printCspMeta =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;\">";

function hardenPrintHtml(html: string): string {
  return html.includes("<head>")
    ? html.replace("<head>", "<head>" + printCspMeta)
    : printCspMeta + html;
}

type PlaywrightBrowser = {
  readonly newContext: (options?: { readonly offline?: boolean }) => Promise<{
    readonly newPage: () => Promise<{
      readonly setViewportSize: (size: {
        readonly width: number;
        readonly height: number;
      }) => Promise<void>;
      readonly setContent: (html: string, options: { readonly waitUntil: "load" }) => Promise<void>;
      readonly evaluate: <T>(fn: () => Promise<T>) => Promise<T>;
      readonly pdf: (options: {
        readonly printBackground: boolean;
        readonly preferCSSPageSize: boolean;
        readonly margin: {
          readonly top: string;
          readonly right: string;
          readonly bottom: string;
          readonly left: string;
        };
      }) => Promise<Buffer>;
      readonly close: () => Promise<void>;
    }>;
    readonly close: () => Promise<void>;
  }>;
  readonly isConnected: () => boolean;
  readonly close: () => Promise<void>;
};

async function launchChromium(): Promise<PlaywrightBrowser> {
  const { chromium } = await import("@playwright/test");

  if (process.platform === "linux") {
    try {
      return await chromium.launch({
        args: chromiumArgs,
        executablePath: nixosChromiumPath,
      });
    } catch {
      // Fall back to Playwright's bundled Chromium when not on NixOS.
    }
  }

  return await chromium.launch({ args: chromiumArgs });
}

function createDevPdfPrinter() {
  let browserPromise: Promise<PlaywrightBrowser> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let activeJobs = 0;

  function scheduleIdleClose() {
    if (idleTimer !== undefined) clearTimeout(idleTimer);

    if (activeJobs > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      void close();
    }, idleTimeoutMs);
  }

  async function acquireBrowser(): Promise<PlaywrightBrowser> {
    if (browserPromise !== undefined) {
      try {
        const existing = await browserPromise;

        if (existing.isConnected()) return existing;
      } catch {
        // Relaunch below.
      }
    }

    browserPromise = launchChromium();

    return await browserPromise;
  }

  async function close(): Promise<void> {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }

    const current = browserPromise;
    browserPromise = undefined;

    if (current === undefined) return;

    try {
      const browser = await current;
      await browser.close();
    } catch {
      // Ignore shutdown errors.
    }
  }

  const print = Effect.fn("dev.printPdf")(function* (
    pages: readonly (typeof IpcPrintPdfPage.Type)[],
  ) {
    const buffers = yield* Effect.tryPromise({
      try: async () => {
        activeJobs++;

        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }

        try {
          const browser = await acquireBrowser();
          const context = await browser.newContext({ offline: true });
          const results: Uint8Array[] = [];

          const renderSequentially = async (index: number): Promise<void> => {
            const item = pages[index];

            if (item === undefined) return;
            const page = await context.newPage();

            try {
              await page.setViewportSize({
                width: Math.max(1, Math.ceil(item.width)),
                height: Math.max(1, Math.ceil(item.height)),
              });
              await page.setContent(hardenPrintHtml(item.html), { waitUntil: "load" });
              await page.evaluate(async () => {
                await document.fonts.ready;
                await new Promise<void>((resolve) => {
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => resolve());
                  });
                });
              });

              const pdf = await page.pdf({
                printBackground: true,
                preferCSSPageSize: true,
                margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
              });

              results.push(new Uint8Array(pdf));
            } finally {
              await page.close();
            }

            await renderSequentially(index + 1);
          };

          try {
            await renderSequentially(0);
          } finally {
            await context.close();
          }

          return results;
        } finally {
          activeJobs--;
          scheduleIdleClose();
        }
      },
      catch: () => new DevPrintError(),
    });

    return yield* mergeVectorPdfPages(buffers).pipe(Effect.mapError(() => new DevPrintError()));
  });

  return { print, close };
}

function sendJson(res: ServerResponse, status: number, payload: Schema.Json) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

/** Offer the same vector print-to-PDF endpoint on the local Vite dev server. */
export function localPrintPdf(): Plugin {
  return {
    name: "draftroom-print-pdf",
    apply: "serve",
    configureServer(vite) {
      const http = vite.httpServer;

      if (http === null) return;
      const printer = createDevPdfPrinter();
      http.once("close", () => {
        void printer.close();
      });

      vite.middlewares.use((req, res, next) => {
        if (req.url !== "/print-pdf") return next();

        if (!local(req)) {
          res.writeHead(403).end();

          return;
        }

        if (req.method === "GET") {
          sendJson(res, 200, { available: true });

          return;
        }

        if (req.method !== "POST") {
          res.writeHead(405, { Allow: "GET, POST" }).end();

          return;
        }

        Effect.runFork(
          readRequestBody(req).pipe(
            Effect.flatMap(decodeBody),
            Effect.flatMap(({ pages }) => printer.print(pages)),
            Effect.match({
              onFailure: (error) => {
                if (res.headersSent) return;

                if (Schema.isSchemaError(error)) {
                  sendJson(res, 400, { code: "InvalidArguments" });

                  return;
                }

                if (Predicate.isTagged(error, "BodyTooLarge")) {
                  sendJson(res, 413, { code: "PdfTooLarge" });

                  return;
                }

                sendJson(res, 500, { code: "PdfFailed" });
              },
              onSuccess: (pdf) => {
                if (!res.headersSent) sendJson(res, 200, { pdf });
              },
            }),
          ),
        );
      });
    },
  };
}
