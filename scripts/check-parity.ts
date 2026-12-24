import { NodeFileSystem } from "@effect/platform-node";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Schema, Effect, FileSystem } from "effect";

const areas = [
  "canvas",
  "input",
  "layout",
  "documents",
  "text",
  "artboards",
  "rendering",
  "output",
  "styles",
  "components",
  "collaboration",
  "import",
  "mcp",
  "desktop",
] as const;

const area = Schema.Literals(areas);

const nonblank = Schema.String.check(Schema.isPattern(/\S/));

const pending = Schema.Struct({
  status: Schema.Literal("pending"),
  reviewedAt: Schema.Null,
  reviewer: Schema.Null,
  reportPath: Schema.Null,
  notes: nonblank,
});

const completed = Schema.Struct({
  status: Schema.Literal("completed"),
  reviewedAt: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
  reviewer: nonblank,
  reportPath: nonblank,
  notes: nonblank,
});

const scenario = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/)),
  area,
  title: nonblank,
  scenario: nonblank,
  status: Schema.Literals(["open", "implemented", "verified"]),
  acceptanceCriteria: Schema.NonEmptyArray(nonblank),
  evidence: Schema.Struct({
    productTest: Schema.NullOr(nonblank),
    parityComparison: Schema.NullOr(nonblank),
  }),
  notes: Schema.String,
});

const inventory = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  project: Schema.Literal("draftroom"),
  target: nonblank,
  manualReview: Schema.Union([pending, completed]),
  areas: Schema.NonEmptyArray(Schema.Struct({ id: area, title: nonblank, description: nonblank })),
  scenarios: Schema.NonEmptyArray(scenario),
});

class InventoryError extends Schema.TaggedError<
  InventoryError,
  { readonly brand: unique symbol }
>()("InventoryError", { message: Schema.String }) {}

function invalid(message: string) {
  return new InventoryError({ message });
}

const check = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(resolve(import.meta.dirname, ".."));

  const source = yield* fs.readFileString(resolve(root, "docs/parity.json"));

  const data = yield* Schema.decodeEffect(Schema.fromJsonString(inventory), {
    onExcessProperty: "error",
  })(source);

  const ids = new Set<string>();

  const paths = new Set<string>();

  const counts = { open: 0, implemented: 0, verified: 0 };

  const evidence = Effect.fnUntraced(function* (path: string) {
    const full = yield* fs.realPath(resolve(root, path));
    const local = relative(root, full);

    if (
      isAbsolute(path) ||
      isAbsolute(local) ||
      local.startsWith(".." + sep) ||
      local !== path ||
      ["docs/parity.json", "docs/parity.md", "scripts/check-parity.ts"].includes(local)
    )
      return yield* invalid("Invalid evidence path " + path);
    const stat = yield* fs.stat(full);

    if (stat.type !== "File" || stat.size === 0n) return yield* invalid("Missing evidence " + path);
    paths.add(local);

    return local;
  });

  for (const id of areas) {
    if (
      data.areas.filter((entry) => entry.id === id).length !== 1 ||
      !data.scenarios.some((item) => item.area === id)
    )
      return yield* invalid("Missing or duplicate area " + id);
  }

  for (const item of data.scenarios) {
    const {
      id,
      status,
      evidence: { productTest, parityComparison },
    } = item;

    if (ids.has(id)) return yield* invalid("Duplicate scenario " + id);
    ids.add(id);
    counts[status]++;

    if (status === "open") {
      if (productTest !== null || parityComparison !== null)
        return yield* invalid("Unexpected evidence for " + id);
      continue;
    }

    if (productTest === null || !/\.(test|spec)\.tsx?$/.test(productTest))
      return yield* invalid("Expected a test for " + id);
    yield* evidence(productTest);

    if (status === "verified" && parityComparison === null)
      return yield* invalid("Missing comparison for " + id);

    if (parityComparison !== null) {
      if (parityComparison === productTest)
        return yield* invalid("Expected separate comparison for " + id);
      yield* evidence(parityComparison);
    }
  }

  const review = data.manualReview;

  if (review.status === "completed") {
    if (
      paths.has(review.reportPath) ||
      !Number.isFinite(Date.parse(review.reviewedAt)) ||
      new Date(review.reviewedAt).toISOString().slice(0, 10) !== review.reviewedAt
    )
      return yield* invalid("Invalid gap review");
    yield* evidence(review.reportPath);
  }

  process.stdout.write(
    [
      ids.size + " scenarios",
      counts.verified + " verified",
      counts.implemented + " implemented",
      counts.open + " open",
      "Inventory review " + review.status,
    ].join(" | ") + "\n",
  );

  if (
    process.argv.includes("--complete") &&
    (counts.verified !== ids.size || review.status !== "completed")
  )
    process.exitCode = 1;

  return counts;
});

await Effect.runPromise(check.pipe(Effect.provide(NodeFileSystem.layer)));
