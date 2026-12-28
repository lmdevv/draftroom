import { expect, test, type Page } from "@playwright/test";
import {
  encodeWebSnapshot,
  initialWebSnapshotStyle,
  webSnapshotClipboardMarker,
  type WebSnapshotDocument,
  type WebSnapshotNode,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { Effect, Schema } from "effect";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

const evil = "https://evil.invalid/";

const text = (words: string, style: Partial<WebSnapshotStyle> = {}): WebSnapshotNode => ({
  kind: "text",
  text: words,
  rect: { x: 10, y: 10, width: 200, height: 20 },
  style: { ...initialWebSnapshotStyle, display: "inline", ...style },
});

const drawing = (inner: string): WebSnapshotNode => ({
  kind: "svg",
  markup: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:s="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}<circle cx="12" cy="12" r="10"/></svg>`,
  rect: { x: 10, y: 40, width: 24, height: 24 },
  style: initialWebSnapshotStyle,
});

function snapshot(children: readonly WebSnapshotNode[], style: Partial<WebSnapshotStyle> = {}) {
  const doc: WebSnapshotDocument = {
    version: 1,
    mode: "element",
    viewportWidth: 300,
    contentHeight: 120,
    htmlBackgroundColor: "",
    htmlBackgroundImage: "none",
    omissions: [],
    body: {
      kind: "element",
      tagName: "DIV",
      name: "pasted-card",
      rect: { x: 0, y: 0, width: 300, height: 120 },
      style: { ...initialWebSnapshotStyle, backgroundColor: "rgb(241, 245, 249)", ...style },
      children,
    },
  };

  return Effect.runSync(encodeWebSnapshot(doc));
}

/** Addresses outside this computer that the page asked for. */
function outsideRequests(page: Page): string[] {
  const requests: string[] = [];

  page.on("request", (request) => {
    const url = new URL(request.url());

    if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1")
      requests.push(decodeURIComponent(request.url()));
  });

  return requests;
}

async function paste(page: Page, data: string) {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, data);
}

async function newDocument(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
}

test("a font name from the clipboard never reaches the network", async ({ page }) => {
  const requests = outsideRequests(page);
  await newDocument(page);
  await paste(
    page,
    snapshot([
      text("Unknown font", { fontFamily: '"Words of a person", "Helvetica Neue", serif' }),
      text("Known font", { fontFamily: '"Secret two", "Source Serif 4", serif' }),
      text("Mono", { fontFamily: '"Secret three", ui-monospace, monospace' }),
    ]),
  );
  await expect(page.getByText("Unknown font").last()).toBeVisible();
  await page.waitForTimeout(500);
  expect(requests.filter((url) => /words|secret|helvetica/i.test(url))).toEqual([]);

  const family = (words: string) =>
    page
      .locator(".camera")
      .getByText(words, { exact: true })
      .last()
      .evaluate((layer) => getComputedStyle(layer).fontFamily);

  expect(await family("Unknown font")).toMatch(/serif/);
  expect(await family("Unknown font")).not.toMatch(/sans-serif|Words/);
  expect(await family("Known font")).toContain("Source Serif 4");
  expect(await family("Mono")).toContain("mono");

  // What the document keeps is what a second person would load.
  const saved = await page.evaluate(() => JSON.stringify(Object.values(localStorage)));
  expect(saved).toContain("Unknown font");
  expect(saved).not.toMatch(/Words of a person|Secret t/);
});

const hostile = {
  "script in a drawing": snapshot([drawing('<script>document.title="PWNED"</script>')]),
  "script with a prefix": snapshot([drawing('<s:script>document.title="PWNED"</s:script>')]),
  "events in a drawing": snapshot([
    drawing(
      '<g onload="document.title=1"><animate onbegin="document.title=1" attributeName="x" dur="1s"/></g>',
    ),
  ]),
  "addresses in a drawing": snapshot([
    drawing(
      `<image href="${evil}a.png"/><image xlink:href="${evil}b.png"/><use href="${evil}c.svg#d"/><style>@import "${evil}d.css"; path { fill: url(${evil}e#f) }</style><rect style="fill:u\\72l(${evil}g)" width="5" height="5"/><foreignObject><iframe src="${evil}h"/></foreignObject>`,
    ),
  ]),
  "background address": snapshot([text("x")], { backgroundImage: `url("${evil}a.png")` }),
  "escaped background address": snapshot([text("x")], {
    backgroundImage: `u\\72l(${evil}a.png), image-set("${evil}b.png" 1x)`,
  }),
  "addresses in other styles": snapshot([text("x")], {
    filter: `url(${evil}a#b)`,
    maskImage: `url(${evil}m.png)`,
    clipPath: `url(${evil}c#d)`,
    boxShadow: `0 0 url(${evil}s)`,
    fontFamily: `x;background:url(${evil}f)`,
  }),
} as const;

for (const [name, data] of Object.entries(hostile))
  test(`a pasted snapshot runs and loads nothing: ${name}`, async ({ page }) => {
    const requests = outsideRequests(page);
    await newDocument(page);
    const title = await page.title();
    await paste(page, data);
    await expect(page.locator('[data-name="pasted-card"]')).toBeVisible();
    await page.waitForTimeout(300);
    expect(await page.title()).toBe(title);
    expect(requests.filter((url) => url.includes("evil"))).toEqual([]);
    const markup = await page.locator(".camera").evaluate((camera) => camera.innerHTML);
    expect(markup).not.toMatch(/evil|<script|:script|onload|onbegin|foreignObject/i);
    const saved = await page.evaluate(() => JSON.stringify(Object.values(localStorage)));
    expect(saved).toContain("pasted-card");
    expect(saved).not.toMatch(/evil|script>|onload|onbegin|foreignObject/i);
  });

const head = webSnapshotClipboardMarker + "1\n";

const wire = (length: number) =>
  head +
  JSON.stringify({
    version: 1,
    mode: "element",
    viewportWidth: 9,
    contentHeight: 9,
    htmlBackgroundColor: "",
    htmlBackgroundImage: "none",
    omissions: [],
    styles: [{}],
    images: [],
    nodes: Array.from({ length }, (_, index) => ({
      kind: "element",
      style: 0,
      rect: [0, 0, 9, 9],
      tagName: "DIV",
      parent: index - 1,
    })),
  });

const broken = {
  "half a snapshot": head + "{",
  "1,900 nested elements": wire(1_900),
  "200,000 nested lists": head + "[".repeat(200_000),
  "no elements": wire(0),
  "more than 5 MB": head + " ".repeat(5 * 1024 * 1024),
} as const;

for (const [name, data] of Object.entries(broken))
  test(`says so and leaves the document alone: ${name}`, async ({ page }) => {
    await newDocument(page);
    await paste(page, data);
    await expect(page.locator("output.status")).toContainText("Nothing pasted.");
    await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  });

test("styles that look for trouble are read in time proportional to their length", async ({
  page,
}) => {
  await newDocument(page);
  const from = Date.now();
  await paste(
    page,
    `<style>.a { color: red; } ${"url(".repeat(250_000)}</style><p class="a">Late</p>`,
  );
  await expect(page.getByText("Late").last()).toBeVisible();
  expect(Date.now() - from).toBeLessThan(5_000);
});

test("thousands of texts in one line arrive on the canvas", async ({ page }) => {
  await newDocument(page);
  await paste(
    page,
    snapshot(
      Array.from({ length: 4_000 }, (_, index) => text(`Word ${String(index)} `.repeat(30))),
    ),
  );
  await expect(page.locator(".camera [data-id]").first()).toBeVisible({ timeout: 25_000 });
  await expect(page.locator(".camera")).toContainText("Word 3999");
});

test("refuses a snapshot that this browser cannot save", async ({ page }) => {
  await newDocument(page);

  // Leave less room than the snapshot needs.
  await page.evaluate(() => {
    for (let size = 1_000_000; size >= 10_000; size = Math.floor(size / 2))
      for (let index = 0; index < 20; index += 1)
        try {
          localStorage.setItem(`filler-${String(size)}-${String(index)}`, "x".repeat(size));
        } catch {
          break;
        }

    localStorage.removeItem("filler-1000000-0");
  });

  const large = snapshot(
    Array.from({ length: 2_000 }, (_, index) => ({
      kind: "element" as const,
      tagName: "P",
      rect: { x: 0, y: index * 30, width: 280, height: 30 },
      style: { ...initialWebSnapshotStyle, backgroundColor: "rgb(255, 255, 255)" },
      children: [text(`Line ${String(index)} `.repeat(50))],
    })),
  );

  await paste(page, large);
  await expect(page.locator("output.status")).toContainText("no room left to save the snapshot");
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await paste(page, snapshot([text("Small one")]));
  await expect(page.getByText("Small one").last()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Small one").last()).toBeVisible();
});

const Cleaned = Schema.Struct({
  prepared: Schema.Struct({
    srcdoc: Schema.String,
    title: Schema.optionalKey(Schema.String),
    omissions: Schema.Array(Schema.String),
  }),
  drawing: Schema.Struct({
    markup: Schema.optionalKey(Schema.String),
    omissions: Schema.Array(Schema.String),
  }),
});

/** Run both cleaners in a browser, because only a browser has a parser. */
async function cleanInPage(page: Page, source: string) {
  await page.route("**/clean-page", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><textarea></textarea><output></output><script type="module" src="/e2e/fixtures/clean-page.ts"></script>',
    }),
  );
  await page.goto("/clean-page");
  await expect(page.locator("output")).toHaveText("ready");
  await page.locator("textarea").fill(source);
  await expect(page.locator("output")).toContainText("prepared");

  return Schema.decodeUnknownSync(Schema.fromJsonString(Cleaned))(
    await page.locator("output").textContent(),
  );
}

const Measured = Schema.fromJsonString(
  Schema.Struct({
    usual: Schema.Struct({ copied: Schema.optionalKey(Schema.Unknown) }),
    late: Schema.Struct({ copied: Schema.Struct({ elements: Schema.Int }) }),
  }),
);

for (const [name, body] of [
  ["elements", "<p>Words</p>".repeat(1_000)],
  ["hidden elements", "<p hidden>Words</p>".repeat(1_000)],
] as const)
  test(`a copy of a page with many ${name} stops when its time is over`, async ({ page }) => {
    await page.route("**/measure-page", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html>${body}<output></output><script type="module" src="/e2e/fixtures/measure-page.ts"></script>`,
      }),
    );
    await page.goto("/measure-page");
    await expect(page.locator("output")).toContainText("late");

    const { usual, late } = Schema.decodeUnknownSync(Measured)(
      await page.locator("output").textContent(),
    );

    expect(usual.copied).toBeUndefined();
    expect(late.copied.elements).toBeLessThan(100);
  });

test("a page is prepared without scripts, embeds and outside addresses", async ({ page }) => {
  const { prepared } = await cleanInPage(
    page,
    `<!doctype html><html><head><title>Studio Landing</title>
<link rel="stylesheet" href="https://example.invalid/site.css">
<style>@import url("https://example.invalid/base.css");
.hero { background-image: linear-gradient(180deg, #111827, #1e293b); }
.photo { background-image: url("${png}"); }
.leak { background-image: url("https://example.invalid/tracker.png"); }
.script { background-image: url("javascript:alert(1)"); }</style>
<script>window.alert('boom')</script></head><body>
<div class="card" onclick="evil()"><a href="javascript:evil()">Link</a>
<img src="https://example.invalid/banner.jpg" srcset="https://example.invalid/2x.jpg 2x">
<img src="${png}" alt="Thumb"><iframe src="https://example.invalid/embed"></iframe>
<video src='https://example.invalid/clip.mp4'></video></div></body></html>`,
  );

  expect(prepared.title).toBe("Studio Landing");
  expect(prepared.srcdoc).toContain("Content-Security-Policy");
  expect(prepared.srcdoc).toContain(
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;",
  );
  expect(prepared.srcdoc).toContain("linear-gradient(180deg, #111827, #1e293b)");
  expect(prepared.srcdoc).toContain(png);

  for (const word of [
    "@import",
    "<script",
    "onclick",
    "javascript:",
    "<iframe",
    "<video",
    "example.invalid",
  ])
    expect(prepared.srcdoc).not.toContain(word);
  expect(prepared.omissions).toEqual(
    expect.arrayContaining([
      "scripts",
      "embedded frames",
      "unsupported media",
      "external stylesheets",
      "external images",
      "external assets",
    ]),
  );
});

test("a drawing keeps what it draws and loses everything else", async ({ page }) => {
  const clean = async (source: string) => (await cleanInPage(page, source)).drawing;

  const { markup = "", omissions } = await clean(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg" onload="evil()" width="24" height="24" data-user="ann"><!-- note --><title>label</title><script>alert(1)</script><s:script>alert(2)</s:script><foreignObject><div>x</div></foreignObject><a href="javascript:evil()"><circle cx="1" cy="1" r="1"/></a><circle cx="12" cy="12" r="10" onclick="evil()" fill="#6346ed"/><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></svg>',
  );

  expect(markup).toContain('fill="#6346ed"');
  expect(markup).toContain("linearGradient");
  expect(markup).not.toMatch(
    /script|foreignObject|onload|onclick|evil|alert|note|label|data-user/i,
  );
  expect(omissions).toEqual(expect.arrayContaining(["scripts", "unsupported SVG elements"]));

  // Entities could write addresses that a search does not see, or grow without an end.
  const entities = await clean(
    '<!DOCTYPE svg [<!ENTITY a "https://evil.invalid/"><!ENTITY b "&a;&a;&a;">]><svg xmlns="http://www.w3.org/2000/svg"><image href="&a;"/><text>&b;</text><style>path{fill:url(&a;)}</style></svg>',
  );

  expect(entities.markup ?? "").not.toContain("ENTITY");
  expect(entities.markup ?? "").not.toMatch(/(?:href="|url\()[^#")]*evil/);
  expect((await clean("<div>no drawing</div>")).markup).toBeUndefined();
});
