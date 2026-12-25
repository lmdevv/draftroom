import { afterEach, describe, expect, it } from "vitest";
import { Effect, Exit, Fiber, Predicate, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { PDFDocument } from "pdf-lib";
import { PdfPages, writePdfPages } from "./pdf-pages.ts";
import { encodePdf } from "./pdf.ts";

const originalWorkerDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");

const samplePng =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

const decodePages = Schema.decodeUnknownEffect(PdfPages);

type PageInput = (typeof PdfPages.Encoded)[number];

type WorkerRecord = {
  readonly url: string | URL;
  readonly options: WorkerOptions | undefined;
  readonly worker: RecordingWorker;
};

class RecordingWorker extends EventTarget implements Worker {
  onmessage: ((this: Worker, ev: MessageEvent) => void) | null = null;
  onmessageerror: ((this: Worker, ev: MessageEvent) => void) | null = null;
  onerror: ((this: AbstractWorker, ev: ErrorEvent) => void) | null = null;
  terminated = false;
  posted: readonly PageInput[] | null = null;

  private readonly onPost: (worker: RecordingWorker, payload: readonly PageInput[]) => void;

  constructor(onPost: (worker: RecordingWorker, payload: readonly PageInput[]) => void) {
    super();
    this.onPost = onPost;
  }

  postMessage(message: readonly PageInput[]) {
    this.posted = message;
    this.onPost(this, message);
  }

  terminate() {
    this.terminated = true;
  }
}

function installFakeWorker(
  onPost: (worker: RecordingWorker, payload: readonly PageInput[]) => void,
  options?: { readonly failOnConstruct?: boolean },
): WorkerRecord[] {
  const records: WorkerRecord[] = [];

  class FakeWorker extends RecordingWorker {
    constructor(url: string | URL, workerOptions?: WorkerOptions) {
      super(onPost);

      if (options?.failOnConstruct === true) throw new Error("Blocked worker");

      records.push({ url, options: workerOptions, worker: this });
    }
  }

  Object.defineProperty(globalThis, "Worker", {
    value: FakeWorker,
    configurable: true,
    writable: true,
  });

  return records;
}

async function encodeAndRespond(worker: RecordingWorker, payload: readonly PageInput[]) {
  const result = await Effect.runPromise(
    decodePages(payload).pipe(
      Effect.flatMap(writePdfPages),
      Effect.orElseSucceed(() => null),
    ),
  );

  if (!worker.terminated) {
    worker.dispatchEvent(new MessageEvent("message", { data: result }));
  }
}

afterEach(() => {
  if (originalWorkerDescriptor === undefined) {
    Reflect.deleteProperty(globalThis, "Worker");
  } else {
    Object.defineProperty(globalThis, "Worker", originalWorkerDescriptor);
  }
});

describe("encodePdf", () => {
  it("runs encoding on a dedicated module worker and terminates it on success", async () => {
    const records = installFakeWorker((worker, payload) => {
      void encodeAndRespond(worker, payload);
    });

    const base64 = await Effect.runPromise(
      encodePdf([
        { width: 96, height: 192, png: samplePng },
        { width: 200, height: 100, png: samplePng },
      ]),
    );

    expect(records).toHaveLength(1);
    expect(String(records[0]?.url)).toContain("pdf-worker.ts");
    expect(records[0]?.options).toEqual({ type: "module" });
    expect(records[0]?.worker.terminated).toBe(true);

    const document = await PDFDocument.load(Buffer.from(base64, "base64"));
    expect(document.getPageCount()).toBe(2);
    expect(document.getPages()[0]?.getSize()).toEqual({ width: 72, height: 144 });
    expect(document.getPages()[1]?.getSize()).toEqual({ width: 150, height: 75 });
  });

  it("spawns one dedicated worker per call and terminates every worker", async () => {
    const records = installFakeWorker((worker, payload) => {
      void encodeAndRespond(worker, payload);
    });

    await Effect.runPromise(encodePdf([{ width: 96, height: 96, png: samplePng }]));
    await Effect.runPromise(encodePdf([{ width: 96, height: 96, png: samplePng }]));

    expect(records).toHaveLength(2);
    expect(records[0]?.worker).not.toBe(records[1]?.worker);
    expect(records[0]?.worker.terminated).toBe(true);
    expect(records[1]?.worker.terminated).toBe(true);
  });

  it("fails with a payload-less PdfFailure when Worker is unavailable or construction throws", async () => {
    Object.defineProperty(globalThis, "Worker", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const missingError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
    );

    expect(missingError).toBeInstanceOf(Error);
    expect(Predicate.isTagged("PdfFailure")(missingError)).toBe(true);
    expect(Object.keys(missingError).filter((key) => key !== "_tag")).toEqual([]);

    const caught = await Effect.runPromise(
      encodePdf([{ width: 96, height: 96, png: samplePng }]).pipe(
        Effect.catchTag("PdfFailure", () => Effect.succeed("handled")),
      ),
    );

    expect(caught).toBe("handled");

    installFakeWorker(() => {}, { failOnConstruct: true });

    const ctorError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
    );

    expect(Predicate.isTagged("PdfFailure")(ctorError)).toBe(true);
  });

  it("fails with PdfFailure when the worker rejects invalid page inputs", async () => {
    const records = installFakeWorker((worker, payload) => {
      void encodeAndRespond(worker, payload);
    });

    const invalidRequests: readonly (readonly PageInput[])[] = [
      [],
      [{ width: 0, height: 96, png: samplePng }],
      [{ width: -1, height: 96, png: samplePng }],
      [{ width: 96, height: Number.NaN, png: samplePng }],
      [{ width: 96, height: Number.POSITIVE_INFINITY, png: samplePng }],
      [{ width: 96, height: 96, png: "" }],
      [{ width: 96, height: 96, png: `data:image/png;base64,${samplePng}` }],
      [{ width: 96, height: 96, png: `${samplePng}\n` }],
      [{ width: 96, height: 96, png: "not-base64!" }],
    ];

    const errors = await Promise.all(
      invalidRequests.map((pages) => Effect.runPromise(Effect.flip(encodePdf(pages)))),
    );

    for (const error of errors) {
      expect(Predicate.isTagged("PdfFailure")(error)).toBe(true);
    }

    expect(records).toHaveLength(invalidRequests.length);

    for (const entry of records) expect(entry.worker.terminated).toBe(true);

    // Valid base64 of non-PNG bytes reaches the worker, fails schema decoding, and terminates it.
    const nonPngError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: Base64.encode("not a png") }])),
    );

    expect(Predicate.isTagged("PdfFailure")(nonPngError)).toBe(true);
    expect(records).toHaveLength(invalidRequests.length + 1);
    expect(records.at(-1)?.worker.terminated).toBe(true);
  });

  it("fails with PdfFailure and terminates the worker on invalid responses", async () => {
    const invalidResponses = [
      null,
      undefined,
      "",
      123,
      {},
      Base64.encode("not a pdf file at all"),
      Base64.encode("%PDF-1.7\nno trailer here"),
      `data:application/pdf;base64,${Base64.encode("%PDF-1.7\n%%EOF")}`,
      `${Base64.encode("%PDF-1.7\n%%EOF")}\n`,
      "JVBERi0!invalid!",
    ];

    let index = 0;

    const records = installFakeWorker((worker) => {
      const response = invalidResponses[index];
      index += 1;

      queueMicrotask(() => {
        worker.dispatchEvent(new MessageEvent("message", { data: response }));
      });
    });

    const errors = await Effect.runPromise(
      Effect.forEach(invalidResponses, () =>
        Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
      ),
    );

    expect(records).toHaveLength(invalidResponses.length);

    for (const error of errors) {
      expect(Predicate.isTagged("PdfFailure")(error)).toBe(true);
    }

    for (const record of records) {
      expect(record.worker.terminated).toBe(true);
    }
  });

  it("fails with PdfFailure and terminates the worker on worker error, messageerror, or postMessage throw", async () => {
    let prevented = false;

    const errorRecords = installFakeWorker((worker) => {
      queueMicrotask(() => {
        const event = new Event("error", { cancelable: true });
        worker.dispatchEvent(event);
        prevented = event.defaultPrevented;
      });
    });

    const workerError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
    );

    expect(Predicate.isTagged("PdfFailure")(workerError)).toBe(true);
    expect(prevented).toBe(true);
    expect(errorRecords[0]?.worker.terminated).toBe(true);

    const messageErrorRecords = installFakeWorker((worker) => {
      queueMicrotask(() => {
        worker.dispatchEvent(new Event("messageerror"));
      });
    });

    const messageError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
    );

    expect(Predicate.isTagged("PdfFailure")(messageError)).toBe(true);
    expect(messageErrorRecords[0]?.worker.terminated).toBe(true);

    const postThrowRecords = installFakeWorker(() => {
      throw new Error("DataCloneError");
    });

    const postThrowError = await Effect.runPromise(
      Effect.flip(encodePdf([{ width: 96, height: 96, png: samplePng }])),
    );

    expect(Predicate.isTagged("PdfFailure")(postThrowError)).toBe(true);
    expect(postThrowRecords[0]?.worker.terminated).toBe(true);
  });

  it("terminates the worker when the effect is interrupted", async () => {
    let started: (() => void) | undefined;

    const workerStarted = new Promise<void>((resolve) => {
      started = resolve;
    });

    const records = installFakeWorker(() => {
      started?.();
    });

    const fiber = Effect.runFork(encodePdf([{ width: 96, height: 96, png: samplePng }]));
    await workerStarted;

    expect(records).toHaveLength(1);
    expect(records[0]?.worker.terminated).toBe(false);

    await Effect.runPromise(Fiber.interrupt(fiber));
    const exit = await Effect.runPromise(Fiber.await(fiber));
    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect(records[0]?.worker.terminated).toBe(true);
  });
});
