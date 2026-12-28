import { expect, test, type Page } from "@playwright/test";
import { Redacted, Schema } from "effect";
import { fromSheet, LayerId, newLayer } from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { differentShare } from "./compare-pixels.ts";
import { enable, invoke } from "./mcp-client.ts";
import { diceOf } from "./placement-cases.ts";
import { openHtml, placementDifferences, type PlacementCase } from "./placement-fixture.ts";

function object(page: Page, name: string) {
  return page.locator(`.camera [data-name="${name}"]`);
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function pasteHtml(page: Page, html: string) {
  await page.evaluate((markup) => {
    const data = new DataTransfer();
    data.setData("text/html", markup);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
  }, html);
}

const inlineSnippetCases: readonly PlacementCase[] = [
  {
    name: "ib0",
    html: `<div layer-name="ib0 box" style="width:420px;padding:12px;background:#ffffff;font:16px/24px Arial,sans-serif">Press <kbd layer-name="ib0 kbd" style="display:inline-block;padding:2px 8px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;font-family:monospace">K</kbd> to open</div>`,
  },
  {
    name: "ib1",
    html: `<div layer-name="ib1 box" style="width:420px;padding:12px;background:#ffffff;font:16px/24px Arial,sans-serif">Run <code layer-name="ib1 code" style="display:inline-block;padding:2px 6px;background:#fee2e2;color:#991b1b;border-radius:4px;font-family:monospace">build</code> now</div>`,
  },
  {
    name: "ib2",
    html: `<div layer-name="ib2 box" style="width:420px;padding:12px;background:#ffffff;font:16px/24px Arial,sans-serif">Ready <a layer-name="ib2 cta" href="https://example.com" style="display:inline-block;padding:6px 14px;background:#2563eb;color:#ffffff;border-radius:6px;text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,0.2)">Start</a> here</div>`,
  },
  {
    name: "ib3",
    html: `<div layer-name="ib3 box" style="width:420px;padding:12px;background:#ffffff;font:16px/24px Arial,sans-serif">Status <span layer-name="ib3 pill" style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;background:#dcfce7;color:#166534;border:1px solid #86efac;border-radius:999px;margin-left:6px"><span layer-name="ib3 dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#16a34a"></span><span layer-name="ib3 label">Live</span></span></div>`,
  },
  {
    name: "ib4",
    html: `<div layer-name="ib4 box" style="width:360px;padding:10px;background:#ffffff;font:16px/24px Arial,sans-serif"><span layer-name="ib4 a" style="display:inline-block;width:90px;height:32px;padding:4px 8px;background:#e0f2fe;border-radius:6px;margin-right:8px">One</span><span layer-name="ib4 b" style="display:inline-block;width:90px;height:32px;padding:4px 8px;background:#fce7f3;border-radius:6px">Two</span></div>`,
  },
];

test("inline boxes table matches Chromium box positions and rendered pixels, while plain spans stay text runs", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  const reference = await context.newPage();
  await reference.setViewportSize({ width: 1484, height: 1066 });
  await page.bringToFront();

  // 1. Box-position parity against Chromium on the inline-box table.
  expect(await placementDifferences(page, reference, inlineSnippetCases)).toEqual([]);

  // 2. Pixel comparison on a styled inline-box card between Chromium and Draftroom.
  const pixelCard = `<div layer-name="InlineCard" style="width:460px;padding:18px;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;display:flex;flex-direction:column;gap:12px;font:16px/24px Arial,sans-serif;color:#111827">
    <p layer-name="PlainRuns" style="margin:0">Plain <strong style="font-weight:700">bold</strong> and <em style="font-style:italic">italic</em> and <a href="https://example.com" style="color:#2563eb">link</a> stay runs.</p>
    <p layer-name="ShortcutLine" style="margin:0">Press <kbd layer-name="KeyBadge" style="display:inline-block;padding:2px 8px;background:#f1f5f9;border:1px solid #94a3b8;border-radius:4px;font-family:monospace">K</kbd> to open <code layer-name="CodeChip" style="display:inline-block;padding:2px 6px;background:#fef3c7;border-radius:4px;font-family:monospace">cmd</code></p>
    <p layer-name="ButtonLine" style="margin:0">Try <a layer-name="LinkBtn" href="https://example.com" style="display:inline-block;padding:6px 14px;background:#2563eb;color:#ffffff;border-radius:6px;text-decoration:none">Launch</a> now</p>
  </div>`;

  await reference.setContent(
    `<!doctype html><style>*{box-sizing:border-box}body{margin:0;background:#ffffff}</style>${pixelCard}`,
  );
  await reference.evaluate(() => document.fonts.ready);
  const refShot = await reference.locator('[layer-name="InlineCard"]').screenshot();

  await openHtml(page, pixelCard, "InlineCard");
  await page.keyboard.press("Shift+Escape");
  await page.evaluate(() => document.fonts.ready);
  const canvasShot = await object(page, "InlineCard").screenshot();

  const diff = await differentShare(page, refShot, canvasShot);
  expect(diff).toBeLessThan(0.06);

  // Plain inline spans stayed a single Text layer with runs; styled inline boxes became Frames.
  await expect(object(page, "PlainRuns")).toHaveAttribute("data-kind", "Text");
  await expect(object(page, "KeyBadge")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "KeyBadge")).toHaveCSS("background-color", "rgb(241, 245, 249)");
  await expect(object(page, "CodeChip")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "LinkBtn")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "LinkBtn").locator("a")).toHaveAttribute("href", "https://example.com");
  await expect(object(page, "LinkBtn").locator("a")).toHaveCSS("text-decoration-line", "none");

  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: "test-results/shot-inline-boxes-1484x1066.png" });

  // Single undo removes the entire import cleanly.
  await button(page, "Undo").click();
  await expect(object(page, "InlineCard")).toHaveCount(0);
});

test("wrapped paragraph with a mid-sentence badge splits into editable lines with a status message", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();

  await pasteHtml(
    page,
    `<p layer-name="WrappedProse" style="width:240px;padding:12px;background:#ffffff;font:16px/24px Arial,sans-serif;color:#111827">This paragraph wraps onto a second line with a <span layer-name="MidBadge" style="display:inline-block;padding:2px 8px;background:#dbeafe;color:#1d4ed8;border-radius:999px">Beta</span> badge right in the middle and continues cleanly afterwards.</p>`,
  );

  await expect(object(page, "WrappedProse")).toBeVisible();
  await expect(object(page, "MidBadge")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "MidBadge")).toHaveCSS("background-color", "rgb(219, 234, 254)");
  await expect(object(page, "WrappedProse")).toContainText("This paragraph wraps");
  await expect(object(page, "WrappedProse")).toContainText("Beta");
  await expect(object(page, "WrappedProse")).toContainText("continues cleanly");
  await expect(page.locator("output.status")).toContainText(
    "Wrapped text around inline boxes was split into editable lines",
  );

  // One undo removes the whole wrapped paragraph.
  await button(page, "Undo").click();
  await expect(object(page, "WrappedProse")).toHaveCount(0);
});

test("all requested form controls become editable frames with text or drawings and nothing vanishes silently", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();

  const formHtml = `<form layer-name="ControlsBoard" style="display:flex;flex-direction:column;gap:12px;width:520px;padding:20px;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;font:14px/20px Arial,sans-serif;color:#111827">
    <div style="display:flex;gap:12px;align-items:center">
      <input layer-name="ValInput" value="Ada Lovelace" style="width:200px;height:32px">
      <input layer-name="PhInput" placeholder="Enter email" style="width:200px;height:32px">
    </div>
    <div style="display:flex;gap:12px">
      <textarea layer-name="NotesVal" rows="2" cols="24">Line one text</textarea>
      <textarea layer-name="NotesPh" placeholder="Write a note..." rows="2" cols="24"></textarea>
    </div>
    <div style="display:flex;gap:12px;align-items:center">
      <select layer-name="PlanSelect"><option>Starter</option><option selected>Studio</option><option>Team</option></select>
      <select layer-name="MultiSelect" multiple size="2"><option>One</option><option selected>Two</option></select>
      <input layer-name="ColorPick" type="color" value="#2563eb">
    </div>
    <div style="display:flex;gap:16px;align-items:center">
      <input layer-name="CheckOn" type="checkbox" checked>
      <input layer-name="CheckOff" type="checkbox">
      <input layer-name="RadioOn" type="radio" checked>
      <input layer-name="RadioOff" type="radio">
      <input layer-name="Slider" type="range" min="0" max="100" value="70">
    </div>
    <div style="display:flex;gap:16px;align-items:center">
      <progress layer-name="Prog" value="65" max="100"></progress>
      <meter layer-name="MeterOk" min="0" max="100" low="30" high="70" optimum="90" value="85"></meter>
      <meter layer-name="MeterWarn" min="0" max="100" low="30" high="70" optimum="90" value="50"></meter>
      <meter layer-name="MeterLow" min="0" max="100" low="30" high="70" optimum="90" value="15"></meter>
    </div>
    <input layer-name="FileUpload" type="file" multiple>
    <fieldset layer-name="GroupBox"><legend layer-name="GroupLegend">Account</legend><p style="margin:0">Member details</p></fieldset>
    <div style="display:flex;gap:16px">
      <details layer-name="ClosedDet"><summary layer-name="ClosedSum">More info</summary><p layer-name="HiddenBody">Secret body</p></details>
      <details layer-name="OpenDet" open><summary layer-name="OpenSum">Open info</summary><p layer-name="ShownBody">Visible body</p></details>
    </div>
  </form>`;

  await pasteHtml(page, formHtml);
  await expect(object(page, "ControlsBoard")).toBeVisible();

  // Text input: value vs placeholder gray
  await expect(object(page, "ValInput").locator('[data-kind="Text"]')).toHaveText("Ada Lovelace");
  await expect(object(page, "PhInput").locator('[data-kind="Text"]')).toHaveText("Enter email");
  await expect(object(page, "PhInput").locator('[data-kind="Text"]')).toHaveCSS(
    "color",
    "rgb(117, 117, 117)",
  );

  // Textarea: value vs placeholder gray
  await expect(object(page, "NotesVal")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "NotesVal").locator('[data-kind="Text"]')).toHaveText("Line one text");
  await expect(object(page, "NotesPh").locator('[data-kind="Text"]')).toHaveText("Write a note...");
  await expect(object(page, "NotesPh").locator('[data-kind="Text"]')).toHaveCSS(
    "color",
    "rgb(117, 117, 117)",
  );

  // Select: chosen option + chevron, and multiple listbox
  await expect(object(page, "PlanSelect")).toContainText("Studio");
  await expect(object(page, "PlanSelect").locator('[data-kind="Path"]')).toHaveCount(1);
  await expect(object(page, "MultiSelect")).toContainText("One");
  await expect(object(page, "MultiSelect")).toContainText("Two");

  // Checkbox, radio, range, color, file, progress, meter
  await expect(object(page, "CheckOn").locator('[data-kind="Path"]')).toHaveCount(1);
  await expect(object(page, "CheckOff").locator('[data-kind="Path"]')).toHaveCount(0);
  await expect(object(page, "RadioOn").locator('[data-kind="Ellipse"]')).toHaveCount(1);
  await expect(object(page, "RadioOff").locator('[data-kind="Ellipse"]')).toHaveCount(0);
  await expect(object(page, "Slider").locator('[data-name="Thumb"]')).toHaveCount(1);
  await expect(object(page, "ColorPick").locator('[data-name="Swatch"]')).toHaveCSS(
    "background-color",
    "rgb(37, 99, 235)",
  );
  await expect(object(page, "FileUpload")).toContainText("Choose Files");
  await expect(object(page, "FileUpload")).toContainText("No file chosen");
  await expect(object(page, "Prog").locator('[data-name="Bar"]')).toHaveCount(1);
  await expect(object(page, "MeterOk").locator('[data-name="Bar"]')).toHaveCSS(
    "background-color",
    "rgb(22, 163, 74)",
  );
  await expect(object(page, "MeterWarn").locator('[data-name="Bar"]')).toHaveCSS(
    "background-color",
    "rgb(234, 179, 8)",
  );
  await expect(object(page, "MeterLow").locator('[data-name="Bar"]')).toHaveCSS(
    "background-color",
    "rgb(220, 38, 38)",
  );

  // Fieldset + legend and details + summary (closed hides body, open shows body)
  await expect(object(page, "GroupBox")).toContainText("Account");
  await expect(object(page, "GroupBox")).toContainText("Member details");
  await expect(object(page, "ClosedDet")).toContainText("More info");
  await expect(object(page, "HiddenBody")).toHaveCount(0);
  await expect(object(page, "OpenDet")).toContainText("Open info");
  await expect(object(page, "ShownBody")).toBeVisible();

  await page.keyboard.press("Shift+Escape");
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: "test-results/shot-form-controls-1484x1066.png" });

  // Unsupported element never disappears without a message.
  await pasteHtml(
    page,
    `<div layer-name="WithCanvas"><p>Hello</p><canvas width="40" height="40"></canvas></div>`,
  );
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");

  // Single undo removes the second paste, second undo removes the entire form board.
  await button(page, "Undo").click();
  await expect(object(page, "WithCanvas")).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(object(page, "ControlsBoard")).toHaveCount(0);
});

test("lists, tables, headings, and hr import as structured editable layers matching Paper HTML rules", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();

  const docHtml = `<article layer-name="Editorial" style="display:flex;flex-direction:column;gap:12px;width:460px;padding:20px;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;font:16px/24px Arial,sans-serif;color:#111827">
    <h1 layer-name="MainH1" style="margin:0">Heading One</h1>
    <h3 layer-name="SubH3" style="margin:0">Heading Three</h3>
    <hr layer-name="Rule">
    <ul layer-name="Bullets" style="margin:0">
      <li>First item</li>
      <li>Second item</li>
    </ul>
    <ol layer-name="Numbers" start="3" style="margin:0">
      <li>Third step</li>
      <li>Fourth step</li>
    </ol>
    <table layer-name="Pricing" style="width:420px;border-collapse:collapse">
      <caption layer-name="TableCap">Plans</caption>
      <thead><tr style="background:#f1f5f9"><th style="border:1px solid #cbd5e1">Tier</th><th style="border:1px solid #cbd5e1">Price</th></tr></thead>
      <tbody>
        <tr><td style="border:1px solid #cbd5e1">Free</td><td style="border:1px solid #cbd5e1">$0</td></tr>
        <tr><td colspan="2" style="border:1px solid #cbd5e1;background:#eff6ff">Custom Enterprise</td></tr>
      </tbody>
    </table>
  </article>`;

  await pasteHtml(page, docHtml);
  await expect(object(page, "Editorial")).toBeVisible();

  // Headings get UA font-size and bold defaults.
  await expect(object(page, "MainH1")).toHaveCSS("font-size", "32px");
  await expect(object(page, "MainH1").locator(".copy")).toHaveCSS("font-weight", "700");
  await expect(object(page, "SubH3").locator(".copy")).toHaveCSS("font-weight", "700");

  // Horizontal rule is a visible 1px Rectangle.
  await expect(object(page, "Rule")).toHaveAttribute("data-kind", "Rectangle");
  await expect(object(page, "Rule")).toHaveCSS("height", "1px");

  // Bullets are shapes, as on a saved page, and numbers are text.
  await expect(object(page, "Bullets").locator('[data-name="Bullet"]')).toHaveCount(2);
  await expect(object(page, "Bullets")).toContainText("First item");
  await expect(object(page, "Numbers")).toContainText("3.");
  await expect(object(page, "Numbers")).toContainText("4.");

  // Table becomes a Grid with caption, header, rows, and colspan.
  await expect(object(page, "Pricing")).toContainText("Plans");
  await expect(object(page, "Pricing")).toContainText("Tier");
  await expect(object(page, "Pricing")).toContainText("Custom Enterprise");

  await page.keyboard.press("Shift+Escape");
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: "test-results/shot-lists-tables-headings-1484x1066.png" });

  await button(page, "Undo").click();
  await expect(object(page, "Editorial")).toHaveCount(0);
});

const randomSeeds = [1, 2, 3] as const;

for (const seed of randomSeeds) {
  test(`random inline boxes and form controls import cleanly with Chromium parity, seed ${String(seed)}`, async ({
    page,
    context,
  }) => {
    const dice = diceOf(seed * 97_117);
    const colors = ["#e0f2fe", "#fef3c7", "#dcfce7", "#fce7f3", "#f1f5f9"] as const;
    const inlineCases: PlacementCase[] = [];

    for (let i = 0; i < 12; i += 1) {
      const name = `ri${String(i)}`;
      const bg = dice.pick(colors);
      const px = dice.int(4, 12);
      const py = dice.int(2, 6);
      const rad = dice.pick([0, 4, 8, 999]);
      const tag = dice.pick(["span", "kbd", "code", "a"]);
      const href = tag === "a" ? ' href="https://example.com"' : "";
      const border = dice.chance(0.5) ? "border:1px solid #94a3b8;" : "";
      const margin = dice.chance(0.4) ? `margin-left:${String(dice.int(2, 10))}px;` : "";
      const display = dice.pick(["inline-block", "inline-flex"]);

      inlineCases.push({
        name,
        html: `<div layer-name="${name} line" style="width:440px;padding:10px;background:#ffffff;font:16px/24px Arial,sans-serif">Start <${tag}${href} layer-name="${name} box" style="display:${display};padding:${String(py)}px ${String(px)}px;background:${bg};border-radius:${String(rad)}px;${border}${margin}text-decoration:none;color:#111827">Tag${String(i)}</${tag}> end</div>`,
      });
    }

    await page.goto("/");
    const reference = await context.newPage();
    await page.bringToFront();
    expect(await placementDifferences(page, reference, inlineCases)).toEqual([]);

    // Also generate random form controls and verify each imports visibly and undoes in one step.
    const controlSnippets: string[] = [];

    for (let i = 0; i < 12; i += 1) {
      const name = `rf${String(i)}`;
      const kind = i % 10;

      if (kind === 0)
        controlSnippets.push(
          `<textarea layer-name="${name}" placeholder="Note ${String(i)}">${dice.chance(0.5) ? `Val ${String(i)}` : ""}</textarea>`,
        );
      else if (kind === 1)
        controlSnippets.push(
          `<select layer-name="${name}"><option>A${String(i)}</option><option selected>B${String(i)}</option></select>`,
        );
      else if (kind === 2)
        controlSnippets.push(
          `<progress layer-name="${name}" value="${String(dice.int(10, 90))}" max="100"></progress>`,
        );
      else if (kind === 3)
        controlSnippets.push(
          `<meter layer-name="${name}" min="0" max="100" low="30" high="70" optimum="90" value="${String(dice.int(5, 95))}"></meter>`,
        );
      else if (kind === 4)
        controlSnippets.push(
          `<input layer-name="${name}" type="checkbox"${dice.chance(0.5) ? " checked" : ""}>`,
        );
      else if (kind === 5)
        controlSnippets.push(
          `<input layer-name="${name}" type="radio"${dice.chance(0.5) ? " checked" : ""}>`,
        );
      else if (kind === 6)
        controlSnippets.push(
          `<input layer-name="${name}" type="range" min="0" max="100" value="${String(dice.int(0, 100))}">`,
        );
      else if (kind === 7)
        controlSnippets.push(`<input layer-name="${name}" type="color" value="#16a34a">`);
      else if (kind === 8)
        controlSnippets.push(
          `<input layer-name="${name}" type="file"${dice.chance(0.5) ? " multiple" : ""}>`,
        );
      else
        controlSnippets.push(
          `<details layer-name="${name}"${dice.chance(0.5) ? " open" : ""}><summary>Sum ${String(i)}</summary><p>Body</p></details>`,
        );
    }

    await button(page, "New document").click();
    await pasteHtml(
      page,
      `<form layer-name="RandForms" style="display:flex;flex-direction:column;gap:8px;width:320px;padding:12px;background:#ffffff">${controlSnippets.join("")}</form>`,
    );

    await expect(object(page, "RandForms")).toBeVisible();

    const boxes = await Promise.all(
      Array.from({ length: 12 }, (_, i) => object(page, `rf${String(i)}`).boundingBox()),
    );

    for (const [i, box] of boxes.entries()) {
      expect(box, `rf${String(i)} should have a visible box`).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(10);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(8);
    }

    await button(page, "Undo").click();
    await expect(object(page, "RandForms")).toHaveCount(0);
  });
}

test("all entry points (MCP write_html, MCP write_jsx, and web snapshot) share form controls and inline box import with one-step undo", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();

  // 1. Web snapshot with inline badge, textarea, select, checkbox, meter, details, and justify-items
  const snapshotHtml = `<!doctype html><html><head><style>
    .wrap { display: grid; grid-template-columns: 200px 200px; justify-items: center; gap: 12px; padding: 16px; background: #ffffff; }
    .badge { display: inline-block; padding: 3px 8px; background: #dbeafe; border-radius: 6px; }
  </style></head><body><div class="wrap" layer-name="SnapRoot">
    <p>Hi <span class="badge" layer-name="SnapBadge">New</span></p>
    <textarea layer-name="SnapArea">Saved note</textarea>
    <select layer-name="SnapSelect"><option>One</option><option selected>Chosen</option></select>
    <input layer-name="SnapCheck" type="checkbox" checked>
  </div></body></html>`;

  await button(page, "Import web snapshot").click();
  const dialog = page.getByRole("dialog", { name: "Import web snapshot" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("HTML snapshot").fill(snapshotHtml);
  await dialog.getByRole("button", { name: "Import snapshot", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(object(page, "SnapRoot")).toBeVisible();
  await expect(object(page, "SnapBadge")).toHaveAttribute("data-kind", "Frame");
  await expect(object(page, "SnapArea")).toContainText("Saved note");
  await expect(object(page, "SnapSelect")).toContainText("Chosen");
  await expect(object(page, "SnapCheck").locator('[data-kind="Path"]')).toHaveCount(1);

  await button(page, "Undo").click();
  await expect(object(page, "SnapRoot")).toHaveCount(0);

  // 2. MCP write_html and write_jsx
  const { client } = await enable(page, true);

  try {
    const created = await invoke(client, "create_artboard", {
      name: "AgentBoard",
      styles: { width: "480px", height: "360px", backgroundColor: "#ffffff" },
    });

    const { nodes: createdNodes } = Schema.decodeUnknownSync(
      Schema.Struct({ nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String })) }),
    )(created);

    const boardId = createdNodes[0].id;

    expect(boardId).not.toBe("");

    await invoke(client, "write_html", {
      targetNodeId: boardId,
      mode: "insert-children",
      html: `<div layer-name="McpHtmlBox" style="display:flex;flex-direction:column;gap:8px;padding:12px"><p style="margin:0">Hit <kbd layer-name="McpKbd" style="display:inline-block;padding:2px 6px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px">Enter</kbd></p><select layer-name="McpSel"><option selected>Pro</option></select></div>`,
    });

    await expect(object(page, "McpKbd")).toHaveAttribute("data-kind", "Frame");
    await expect(object(page, "McpSel")).toContainText("Pro");

    await invoke(client, "write_jsx", {
      targetNodeId: boardId,
      mode: "insert-children",
      jsx: `<div layer-name="McpJsxBox" style={{ display: "flex", gap: 8, padding: 8 }}><input layer-name="McpCb" type="checkbox" defaultChecked /><textarea layer-name="McpTa" placeholder="Ask..." /><progress layer-name="McpPr" value={50} max={100} /></div>`,
    });

    await expect(object(page, "McpCb").locator('[data-kind="Path"]')).toHaveCount(1);
    await expect(object(page, "McpTa")).toContainText("Ask...");
    await expect(object(page, "McpPr").locator('[data-name="Bar"]')).toHaveCount(1);
  } finally {
    await client.close();
  }
});

test("shared room syncs pasted inline boxes and form controls across browsers with single-author undo and blocks view-only paste", async ({
  browser,
}) => {
  const { dbPath, remove } = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });

  const initialDesign = fromSheet({
    version: 1,
    name: "PasteRoom",
    layers: [
      {
        ...newLayer(LayerId.make("peer-box"), "Rectangle", {
          x: 40,
          y: 40,
          width: 120,
          height: 80,
        }),
        name: "PeerBox",
        fill: "#475569",
      },
    ],
  });

  try {
    const room = await server.createRoom({ design: initialDesign });

    const join = async (name: string, token: string) => {
      const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
      const page = await context.newPage();

      const params = new URLSearchParams({
        room: room.roomId,
        token,
        server: server.wsUrl,
        name,
        color: "#2563eb",
      });

      await page.goto("/#" + params.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

      return { context, page };
    };

    const ann = await join("Ann", Redacted.value(room.editorToken));
    const bob = await join("Bob", Redacted.value(room.editorToken));
    const viewer = await join("Viewer", Redacted.value(room.viewerToken));

    try {
      // Viewer cannot paste into a view-only shared room.
      await pasteHtml(viewer.page, `<div layer-name="BlockedPaste">Denied</div>`);
      await expect(object(viewer.page, "BlockedPaste")).toHaveCount(0);

      // Ann pastes inline box + form controls; Bob sees them live.
      await pasteHtml(
        ann.page,
        `<div layer-name="RoomCard" style="display:flex;flex-direction:column;gap:8px;width:280px;padding:12px;background:#ffffff"><p style="margin:0">Hit <kbd layer-name="RoomKbd" style="display:inline-block;padding:2px 6px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px">S</kbd></p><textarea layer-name="RoomArea" rows="2">Shared note</textarea><select layer-name="RoomSel"><option selected>Live</option></select></div>`,
      );

      await expect(object(bob.page, "RoomCard")).toBeVisible();
      await expect(object(bob.page, "RoomKbd")).toHaveAttribute("data-kind", "Frame");
      await expect(object(bob.page, "RoomArea")).toContainText("Shared note");
      await expect(object(bob.page, "RoomSel")).toContainText("Live");

      // Bob renames his own layer; Ann's undo removes only Ann's paste and leaves Bob's rename.
      await button(bob.page, "PeerBox").click();
      const nameField = bob.page.getByLabel("Layer name", { exact: true });
      await nameField.fill("BobRenamed");
      await nameField.press("Enter");
      await expect(object(ann.page, "BobRenamed")).toBeVisible();

      await button(ann.page, "Undo").click();
      await expect(object(ann.page, "RoomCard")).toHaveCount(0);
      await expect(object(bob.page, "RoomCard")).toHaveCount(0);
      await expect(object(bob.page, "BobRenamed")).toBeVisible();
    } finally {
      await Promise.all([ann.context.close(), bob.context.close(), viewer.context.close()]);
    }
  } finally {
    await server.close();
    await remove();
  }
});
