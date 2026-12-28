import { expect, test, type Page } from "@playwright/test";

type RectBox = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

type ParityCase = {
  readonly name: string;
  readonly html: string;
  readonly root: string;
  readonly items: readonly string[];
};

const parityCases: readonly ParityCase[] = [
  {
    name: "01-row-px-margins",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;width:400px;height:120px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;margin:10px 0 0 15px;background:#ef4444"></div>
      <div layer-name="B" style="width:70px;height:50px;margin:20px 12px 0 8px;background:#3b82f6"></div>
      <div layer-name="C" style="width:50px;height:30px;margin-top:16px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "02-row-auto-margin-beats-justify",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;justify-content:center;width:400px;height:100px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;margin-right:auto;background:#ef4444"></div>
      <div layer-name="B" style="width:60px;height:40px;background:#3b82f6"></div>
      <div layer-name="C" style="width:60px;height:40px;margin-left:12px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "03-row-auto-margin-center",
    root: "Root",
    items: ["A"],
    html: `<div layer-name="Root" style="display:flex;justify-content:flex-start;align-items:flex-start;width:360px;height:120px;background:#f1f5f9">
      <div layer-name="A" style="width:80px;height:40px;margin:auto;background:#6366f1"></div>
    </div>`,
  },
  {
    name: "04-row-negative-margin-overlap",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;width:360px;height:100px;padding:12px;background:#f1f5f9">
      <div layer-name="A" style="width:80px;height:50px;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:50px;margin-left:-24px;margin-top:10px;background:#3b82f6"></div>
      <div layer-name="C" style="width:80px;height:50px;margin-left:-16px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "05-row-percent-margins",
    root: "Root",
    items: ["A", "B"],
    html: `<div layer-name="Root" style="display:flex;width:400px;height:140px;background:#f1f5f9">
      <div layer-name="A" style="width:80px;height:40px;margin-left:10%;margin-top:5%;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:40px;margin-left:5%;background:#3b82f6"></div>
    </div>`,
  },
  {
    name: "06-row-logical-margins",
    root: "Root",
    items: ["A", "B"],
    html: `<div layer-name="Root" style="display:flex;width:380px;height:120px;background:#f1f5f9">
      <div layer-name="A" style="width:70px;height:40px;margin-inline:16px 24px;margin-block:12px 0;background:#ef4444"></div>
      <div layer-name="B" style="width:70px;height:40px;margin-inline-start:10px;margin-block-start:20px;background:#3b82f6"></div>
    </div>`,
  },
  {
    name: "07-hug-row-adds-margins",
    root: "Root",
    items: ["A", "B"],
    html: `<div layer-name="Root" style="display:flex;width:fit-content;gap:8px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;margin:12px 16px 8px 4px;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:50px;margin:4px 10px 14px 6px;background:#3b82f6"></div>
    </div>`,
  },
  {
    name: "08-row-css-order",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;gap:10px;width:360px;height:100px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;order:2;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:40px;order:-1;background:#3b82f6"></div>
      <div layer-name="C" style="width:70px;height:40px;order:1;background:#10b981"></div>
    </div>`,
  },
  {
    name: "09-row-align-self-overrides-align-items",
    root: "Root",
    items: ["A", "B", "C", "D"],
    html: `<div layer-name="Root" style="display:flex;align-items:flex-start;gap:12px;width:400px;height:140px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;align-self:center;background:#ef4444"></div>
      <div layer-name="B" style="width:60px;height:40px;align-self:flex-end;background:#3b82f6"></div>
      <div layer-name="C" style="width:60px;align-self:stretch;background:#10b981"></div>
      <div layer-name="D" style="width:60px;height:30px;background:#f59e0b"></div>
    </div>`,
  },
  {
    name: "10-row-flex-grow-weights",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;gap:10px;width:400px;height:100px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="flex:1;height:40px;background:#ef4444"></div>
      <div layer-name="B" style="flex:2;height:40px;background:#3b82f6"></div>
      <div layer-name="C" style="flex:3;height:40px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "11-row-flex-grow-with-explicit-width",
    root: "Root",
    items: ["A", "B"],
    html: `<div layer-name="Root" style="display:flex;width:400px;height:100px;background:#f1f5f9">
      <div layer-name="A" style="width:80px;height:40px;flex-grow:1;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:40px;flex-grow:3;background:#3b82f6"></div>
    </div>`,
  },
  {
    name: "12-row-flex-shrink-ratios",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;width:300px;height:100px;background:#f1f5f9">
      <div layer-name="A" style="width:120px;height:40px;flex-shrink:0;background:#ef4444"></div>
      <div layer-name="B" style="width:150px;height:40px;flex-shrink:1;background:#3b82f6"></div>
      <div layer-name="C" style="width:150px;height:40px;flex-shrink:2;background:#10b981"></div>
    </div>`,
  },
  {
    name: "13-row-flex-basis-and-grow",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;gap:10px;width:420px;height:100px;background:#f1f5f9">
      <div layer-name="A" style="flex-basis:100px;height:40px;background:#ef4444"></div>
      <div layer-name="B" style="flex:1 0 120px;height:40px;background:#3b82f6"></div>
      <div layer-name="C" style="flex-basis:20%;flex-grow:2;height:40px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "14-row-min-max-limits-px-and-percent",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;gap:8px;width:400px;height:120px;background:#f1f5f9">
      <div layer-name="A" style="flex:1;max-width:90px;height:40px;min-height:60px;background:#ef4444"></div>
      <div layer-name="B" style="flex:1;min-width:140px;max-height:50px;height:90px;background:#3b82f6"></div>
      <div layer-name="C" style="flex:1;max-width:30%;height:40px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "15-row-aspect-ratio",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;align-items:flex-start;gap:12px;width:400px;height:160px;background:#f1f5f9">
      <div layer-name="A" style="width:120px;aspect-ratio:2 / 1;background:#ef4444"></div>
      <div layer-name="B" style="height:80px;aspect-ratio:3 / 2;background:#3b82f6"></div>
      <div layer-name="C" style="flex:1;aspect-ratio:16 / 9;background:#10b981"></div>
    </div>`,
  },
  {
    name: "16-row-translate-and-transform-translate",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;gap:16px;width:400px;height:120px;padding:16px;background:#f1f5f9">
      <div layer-name="A" style="width:60px;height:40px;translate:12px -6px;background:#ef4444"></div>
      <div layer-name="B" style="width:80px;height:40px;transform:translate(10px, 14px);background:#3b82f6"></div>
      <div layer-name="C" style="width:60px;height:40px;translate:50% 0;background:#10b981"></div>
    </div>`,
  },
  {
    name: "17-row-clip-path-perspective-isolation-zindex",
    root: "Root",
    items: ["A", "B"],
    html: `<div layer-name="Root" style="display:flex;gap:12px;width:360px;height:120px;padding:12px;perspective:600px;isolation:isolate;background:#f1f5f9">
      <div layer-name="A" style="width:90px;height:70px;clip-path:inset(4px round 8px);z-index:5;background:#ef4444"></div>
      <div layer-name="B" style="width:90px;height:70px;margin-left:-30px;clip-path:circle(45% at 50% 50%);z-index:2;background:#3b82f6"></div>
    </div>`,
  },
  {
    name: "18-block-column-margins",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="width:320px;height:220px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="width:120px;height:40px;margin:10px 0 0 15px;background:#ef4444"></div>
      <div layer-name="B" style="width:140px;height:36px;margin-top:8px;margin-left:24px;background:#3b82f6"></div>
      <div layer-name="C" style="width:100px;height:32px;margin-top:12px;margin-left:auto;margin-right:auto;background:#10b981"></div>
    </div>`,
  },
  {
    name: "19-flex-column-grow-align-auto-order",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;flex-direction:column;align-items:flex-start;width:260px;height:280px;padding:12px;background:#f1f5f9">
      <div layer-name="A" style="width:100px;height:40px;order:2;margin-top:auto;align-self:flex-end;background:#ef4444"></div>
      <div layer-name="B" style="width:120px;flex-grow:1;align-self:center;background:#3b82f6"></div>
      <div layer-name="C" style="width:80px;height:30px;order:-1;margin-bottom:10px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "20-flex-column-negative-margin-and-translate",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;flex-direction:column;width:240px;height:220px;padding:16px;background:#f1f5f9">
      <div layer-name="A" style="width:120px;height:50px;background:#ef4444"></div>
      <div layer-name="B" style="width:120px;height:50px;margin-top:-14px;margin-left:20px;background:#3b82f6"></div>
      <div layer-name="C" style="width:100px;height:40px;translate:14px -8px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "21-wrapped-row-margins-order-align-self",
    root: "Root",
    items: ["A", "B", "C", "D"],
    html: `<div layer-name="Root" style="display:flex;flex-wrap:wrap;gap:8px 10px;align-content:flex-start;width:260px;height:200px;padding:10px;background:#f1f5f9">
      <div layer-name="A" style="width:90px;height:40px;order:3;margin-left:12px;background:#ef4444"></div>
      <div layer-name="B" style="width:100px;height:60px;order:1;background:#3b82f6"></div>
      <div layer-name="C" style="width:90px;height:36px;order:2;align-self:center;margin-right:10px;background:#10b981"></div>
      <div layer-name="D" style="width:80px;height:44px;order:4;flex-grow:1;background:#f59e0b"></div>
    </div>`,
  },
  {
    name: "22-wrapped-row-basis-minmax-margins",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;flex-wrap:wrap;gap:12px;align-content:flex-start;width:300px;height:220px;padding:12px;background:#f1f5f9">
      <div layer-name="A" style="flex-basis:45%;min-width:110px;height:50px;margin-bottom:6px;background:#ef4444"></div>
      <div layer-name="B" style="flex-basis:45%;max-width:120px;height:50px;margin-left:auto;background:#3b82f6"></div>
      <div layer-name="C" style="flex:1 0 180px;height:46px;margin-top:4px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "23-units-rem-em-vw-lh-calc-min-clamp",
    root: "Root",
    items: ["A", "B", "C"],
    html: `<div layer-name="Root" style="display:flex;padding:1rem;gap:0.5rem;width:25rem;height:10rem;line-height:20px;background:#f1f5f9">
      <div layer-name="A" style="width:5rem;height:3em;margin-left:0.5rem;margin-top:calc(0.5rem + 2px);background:#ef4444"></div>
      <div layer-name="B" style="width:min(80px, 6rem);height:clamp(30px, 2lh, 60px);margin-left:calc(1rem - 4px);background:#3b82f6"></div>
      <div layer-name="C" style="flex-basis:clamp(60px, 5vw, 120px);height:40px;background:#10b981"></div>
    </div>`,
  },
  {
    name: "24-mixed-stress-wrapped-row",
    root: "Root",
    items: ["A", "B", "C", "D"],
    html: `<div layer-name="Root" style="display:flex;flex-wrap:wrap;align-items:flex-start;align-content:flex-start;gap:10px;width:340px;height:240px;padding:12px;perspective:500px;isolation:isolate;background:#f1f5f9">
      <div layer-name="A" style="width:80px;aspect-ratio:2 / 1;order:2;align-self:flex-end;margin-left:auto;z-index:3;background:#ef4444"></div>
      <div layer-name="B" style="flex-grow:2;flex-basis:100px;height:64px;order:1;clip-path:inset(2px round 6px);background:#3b82f6"></div>
      <div layer-name="C" style="width:110px;height:50px;order:3;margin-top:-6px;translate:8px 4px;z-index:4;background:#10b981"></div>
      <div layer-name="D" style="flex:1 0 120px;min-width:100px;max-width:180px;height:44px;order:4;transform:translate(-4px, 6px);background:#f59e0b"></div>
    </div>`,
  },
];

async function measureReference(page: Page, html: string, root: string, items: readonly string[]) {
  await page.setContent(
    `<!doctype html><html><head><style>*{box-sizing:border-box}html{font-size:16px}body{margin:0;font-size:16px}</style></head><body>${html}</body></html>`,
  );

  const entries = await page.evaluate(
    ({ rootName, names }) => {
      const rootEl = document.querySelector(`[layer-name="${rootName}"]`);

      if (rootEl === null) throw new Error("Missing ref root: " + rootName);
      const r = rootEl.getBoundingClientRect();

      const out: (readonly [string, RectBox])[] = [
        [rootName, { left: 0, top: 0, width: r.width, height: r.height }],
      ];

      for (const name of names) {
        const el = document.querySelector(`[layer-name="${name}"]`);

        if (el === null) throw new Error("Missing ref item: " + name);
        const b = el.getBoundingClientRect();
        out.push([
          name,
          {
            left: b.left - r.left,
            top: b.top - r.top,
            width: b.width,
            height: b.height,
          },
        ]);
      }

      return out;
    },
    { rootName: root, names: items },
  );

  return new Map(entries);
}

async function measureDraftroom(page: Page, html: string, root: string, items: readonly string[]) {
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "case.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });

  await expect(page.locator(`.camera [data-name="${root}"]`)).toBeVisible();
  await page.keyboard.press("Digit0");
  await expect(page.locator(".zoom")).toContainText("100%");

  const entries = await page.evaluate(
    ({ rootName, names }) => {
      const rootEl = document.querySelector(`.camera [data-name="${rootName}"]`);

      if (rootEl === null) throw new Error("Missing canvas root: " + rootName);
      const r = rootEl.getBoundingClientRect();

      const out: (readonly [string, RectBox])[] = [
        [rootName, { left: 0, top: 0, width: r.width, height: r.height }],
      ];

      for (const name of names) {
        const el = document.querySelector(`.camera [data-name="${name}"]`);

        if (el === null) throw new Error("Missing canvas item: " + name);
        const b = el.getBoundingClientRect();
        out.push([
          name,
          {
            left: b.left - r.left,
            top: b.top - r.top,
            width: b.width,
            height: b.height,
          },
        ]);
      }

      return out;
    },
    { rootName: root, names: items },
  );

  return new Map(entries);
}

async function verifyCase(page: Page, refPage: Page, index: number): Promise<void> {
  const c = parityCases[index];

  if (c === undefined) return;

  const expected = await measureReference(refPage, c.html, c.root, c.items);
  const actual = await measureDraftroom(page, c.html, c.root, c.items);

  for (const key of [c.root, ...c.items]) {
    const refBox = expected.get(key);
    const gotBox = actual.get(key);
    expect(refBox, `${c.name}/${key} ref`).toBeDefined();
    expect(gotBox, `${c.name}/${key} actual`).toBeDefined();

    if (refBox === undefined || gotBox === undefined) continue;

    expect(
      Math.abs(gotBox.left - refBox.left),
      `${c.name}/${key}.left got=${gotBox.left} ref=${refBox.left}`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(gotBox.top - refBox.top),
      `${c.name}/${key}.top got=${gotBox.top} ref=${refBox.top}`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(gotBox.width - refBox.width),
      `${c.name}/${key}.width got=${gotBox.width} ref=${refBox.width}`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(gotBox.height - refBox.height),
      `${c.name}/${key}.height got=${gotBox.height} ref=${refBox.height}`,
    ).toBeLessThanOrEqual(0.5);
  }

  await verifyCase(page, refPage, index + 1);
}

test("matches real Chromium layout boxes within 0.5px across 24 mixed placement-style cases", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const refPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  try {
    await verifyCase(page, refPage, 0);
  } finally {
    await refPage.close();
  }
});
