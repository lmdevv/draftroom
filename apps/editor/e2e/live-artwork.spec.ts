import { text } from "node:stream/consumers";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer } from "@draftroom/core";
import { Redacted, Schema } from "effect";
import { artworkFixture, ratioless } from "../server/artwork-fixture.ts";
import { DesktopEvent } from "../src/desktop-protocol.ts";
import { imagePack, cutout } from "../src/openrouter-protocol.ts";
import { generateGif } from "../src/generate-gif.ts";
import { defaults } from "../src/artwork.ts";
import { button, enable, invoke } from "./mcp-client.ts";
import { addPage } from "./menu.ts";

const test = base.extend<{
  provider: Awaited<ReturnType<typeof artworkFixture>> & {
    /** Keep the next reply back until `release`, for requests that carry no prompt. */
    hold: () => void;
    release: () => void;
    /** Resolve a specific held prompt out of order when multiple requests run concurrently. */
    releasePrompt: (prompt: string) => void;
  };
}>({
  provider: async ({ page }, runFixture) => {
    const [image, transparent] = await page.evaluate(() =>
      [false, true].map((clear) => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 256;
        const context = canvas.getContext("2d");

        if (!context) throw new Error("Canvas unavailable");

        if (!clear) {
          context.fillStyle = "#126478";
          context.fillRect(0, 0, 320, 256);
        }

        context.fillStyle = "#ef8540";
        context.fillRect(80, 64, 160, 128);

        return canvas.toDataURL().split(",")[1];
      }),
    );

    const gif = generateGif({
      ...defaults,
      format: "gif",
      width: 96,
      height: 64,
      frames: 5,
      prompt: "orbit",
    }).split(",")[1];

    const heldResponses: { readonly prompt: string; readonly send: () => void }[] = [];
    let held = false;

    const pack: (() => void)[] = [];

    const provider = await artworkFixture((body, res) => {
      const promptText = body.prompt ?? "";

      if (held || promptText === "wait" || promptText.startsWith("wait:")) {
        held = false;
        const reply = body.model === cutout ? transparent : image;

        heldResponses.push({
          prompt: promptText,
          send: () => {
            if (!res.writableEnded) {
              res.end(
                JSON.stringify({
                  created: 123,
                  data: [{ b64_json: reply, media_type: "image/png" }],
                }),
              );
            }
          },
        });

        return;
      }

      if (body.prompt === "compare") {
        pack.push(() => {
          if (body.model === imagePack[2]) res.writeHead(402).end();
          else
            res.end(
              JSON.stringify({
                created: 123,
                data: [{ b64_json: image, media_type: "image/png" }],
              }),
            );
        });

        if (pack.length === 4) for (const send of pack) send();

        return;
      }

      if (body.prompt === "decline") {
        res
          .writeHead(402)
          .end(JSON.stringify({ error: { message: Redacted.value(provider.secret) } }));

        return;
      }

      if (body.prompt === "bad") {
        res.end(JSON.stringify({ data: [{ url: "https://example.invalid/no" }] }));

        return;
      }

      let media_type = "image/png";
      let b64_json = body.model === cutout ? transparent : image;

      if (body.output_format === "gif") {
        media_type = "image/gif";
        b64_json = gif;
      } else if (body.output_format === "svg") {
        media_type = "image/svg+xml";
        b64_json = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 144"><path fill="#227755" d="M10 10 L150 20 L50 120 Z"/>' +
            (body.prompt === "unsafe" ? "<script/>" : "") +
            "</svg>",
        ).toString("base64");
      }

      res.end(JSON.stringify({ created: 123, data: [{ b64_json, media_type }] }));
    });

    await page.route("**/api/artwork", async (route) => {
      const result = await provider.post(route.request().postData() ?? "");
      await route.fulfill({
        status: result.status,
        contentType: "application/json",
        body: await result.text(),
      });
    });

    try {
      await page.goto("/");
      await button(page, "New document").click();
      await runFixture({
        ...provider,
        hold: () => {
          held = true;
        },
        release: () => heldResponses.shift()?.send(),
        releasePrompt: (targetPrompt) => {
          const index = heldResponses.findIndex((entry) => entry.prompt === targetPrompt);

          if (index >= 0) heldResponses.splice(index, 1)[0]?.send();
        },
      });
    } finally {
      provider.close();
    }
  },
});

const roots = (page: Page) => page.locator(".camera > [data-id]");

const bar = (page: Page) => page.locator(".art-bar");

const model = (page: Page) => page.getByLabel("Artwork model");

const prompt = (page: Page) => page.getByLabel("Artwork prompt");

const background = (page: Page) =>
  roots(page)
    .first()
    .evaluate((element) => getComputedStyle(element).backgroundImage);

async function connect(page: Page, secret: Redacted.Redacted) {
  await page.keyboard.press("Control+Shift+i");
  await button(page, "Connect").click();
  const settings = page.getByRole("dialog", { name: "OpenRouter settings" });
  await settings.getByLabel("OpenRouter API key").fill(Redacted.value(secret));
  await settings.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(settings).toContainText("session only");
  await expect(settings.getByLabel("OpenRouter API key")).toHaveValue("");
  await button(page, "Close settings").click();
  await expect(bar(page)).toContainText("Your account is charged");
}

async function generate(page: Page, value: string) {
  await prompt(page).fill(value);
  await button(page, "Create").click();
}

async function saved(page: Page) {
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();

  return text(await (await download).createReadStream());
}

test("image uses the chosen ratio and actual dimensions, persists without the key, and selects artwork as reference", async ({
  page,
  provider,
}, info) => {
  await connect(page, provider.secret);
  expect(provider.requests).toHaveLength(0);
  await expect(
    model(page).locator("option").filter({ hasText: "Gemini 3 Pro Image" }),
  ).toBeDisabled();
  await model(page).selectOption({ label: "GPT Image Flare" });
  const ratios = page.getByLabel("Artwork aspect ratio");
  await expect(ratios.locator("option")).toHaveText([
    "1:1",
    "3:2",
    "4:3",
    "16:9",
    "2:3",
    "3:4",
    "9:16",
  ]);
  await ratios.selectOption("16:9");
  await generate(page, "shore");
  await expect(roots(page)).toHaveCount(1);
  expect(provider.requests[0]).toMatchObject({
    model: imagePack[0],
    aspect_ratio: "16:9",
    output_format: "png",
  });
  await expect(page.getByText("320 × 256 px", { exact: true })).toBeVisible();
  const placed = await roots(page).boundingBox();
  const controls = await bar(page).boundingBox();
  expect(placed && controls && placed.y + placed.height <= controls.y).toBe(true);
  await page.screenshot({ path: info.outputPath("desktop-light.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("desktop-dark.png") });
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(button(page, "Create image")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("narrow-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: info.outputPath("narrow-light.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await generate(page, "rework");
  await expect(roots(page)).toHaveCount(2);
  expect(
    provider.requests[1]?.input_references?.[0]?.image_url.url.startsWith("data:image/png;base64,"),
  ).toBe(true);
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(1);
  const original = await background(page);
  const file = await saved(page);
  const state = JSON.stringify(await page.context().storageState({ indexedDB: true }));
  const content = await page.content();
  const session = await page.evaluate(() => JSON.stringify(sessionStorage));

  for (const value of [file, state, content, session])
    expect(value.includes(Redacted.value(provider.secret))).toBe(false);
  await page.reload();
  await expect(roots(page)).toHaveCount(1);
  expect(await background(page)).toBe(original);
});

test("four concurrent requests place three successes in one undo step", async ({
  page,
  provider,
}) => {
  await connect(page, provider.secret);
  await generate(page, "compare");
  await expect(roots(page)).toHaveCount(3);
  await expect(bar(page).getByRole("alert")).toContainText("Grok Imagine 2");
  expect(provider.requests.map((call) => call.model).toSorted()).toEqual(imagePack.toSorted());
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(0);
});

test("GIF retains animation bytes, SVG is editable, text is passed as a reference", async ({
  page,
  provider,
}) => {
  await page.keyboard.press("t");
  await page.mouse.click(650, 380);
  await page.keyboard.type("Lighthouse");
  await page.keyboard.press("Escape");
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "Flare · Animated GIF" });
  await generate(page, "loop");
  await expect(roots(page)).toHaveCount(2);
  expect(provider.requests[0]?.prompt).toContain("Lighthouse");
  expect(provider.requests[0]?.input_references).toHaveLength(1);
  expect(provider.requests[0]?.output_format).toBe("gif");
  await expect(roots(page).last()).toHaveCSS("background-image", /data:image\/gif/);
  await button(page, "Close artwork bar").click();
  await page.keyboard.press("Control+Shift+j");
  await expect(prompt(page)).toHaveValue("");
  await generate(page, "unsafe");
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await expect(roots(page)).toHaveCount(2);
  await generate(page, "beacon");
  await expect(roots(page)).toHaveCount(3);
  await expect(roots(page).last().locator('[data-kind="Path"]')).toHaveCount(1);
  expect(provider.requests.at(-1)?.output_format).toBe("svg");
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(2);
  await page.reload();
  await expect(roots(page).last()).toHaveCSS("background-image", /data:image\/gif/);
});

test("image tools save and apply local colors, trace and remove a background reversibly", async ({
  page,
  provider,
}) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  await generate(page, "blocks");
  await expect(roots(page)).toHaveCount(1);
  const before = await background(page);
  await button(page, "Image tools").click();
  await bar(page).getByText("Vectorize", { exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Vectorize image" })).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Image tools").click();
  await button(page, "Extract colors").click();
  await bar(page).getByLabel("#ef8540").click();
  await button(page, "Save theme color").click();
  expect(await saved(page)).toContain("Image #ef8540");
  await button(page, "Apply to fill").click();
  await expect(roots(page)).toHaveCSS("background-color", "rgb(239, 133, 64)");
  await button(page, "Undo").click();
  expect(await background(page)).toBe(before);
  expect(provider.requests).toHaveLength(1);
  await button(page, "Image tools").click();
  await button(page, "Remove background").click();
  await expect(bar(page)).toContainText("full image");
  await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
  await expect.poll(() => background(page)).not.toBe(before);
  expect(provider.requests[1]).toEqual({
    model: cutout,
    response_format: "b64_json",
    input_references: [
      { type: "image_url", image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) } },
    ],
  });
  await button(page, "Undo").click();
  expect(await background(page)).toBe(before);
});

test("provider errors, cancellation and key removal leave the file unchanged", async ({
  page,
  provider,
}) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  const before = await saved(page);
  await generate(page, "decline");
  await expect(bar(page).getByRole("alert")).toContainText("credit balance");
  await generate(page, "bad");
  await expect(bar(page).getByRole("alert")).toContainText("unreadable image");
  await generate(page, "wait");
  await expect.poll(() => provider.requests.length).toBe(3);
  await button(page, "Cancel").click();
  await expect(button(page, "Create")).toBeVisible();
  expect(provider.requests).toHaveLength(3);
  provider.release();
  await button(page, "OpenRouter settings").click();
  await button(page, "Remove key").click();
  await expect(page.getByText(/Enter your key/)).toBeVisible();
  await button(page, "Close settings").click();
  await expect(roots(page)).toHaveCount(0);
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(roots(page)).not.toHaveCount(0);
  expect(provider.requests).toHaveLength(3);
});

test("MCP only uses a named live model with confirmation", async ({ page, provider }) => {
  await connect(page, provider.secret);
  await button(page, "Close artwork bar").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await invoke(client, "generate_image", { prompt: "local" });
    expect(provider.requests).toHaveLength(0);
    page.once("dialog", (dialog) => void dialog.accept());
    const result = await invoke(client, "generate_image", { prompt: "live", model: imagePack[0] });
    expect(JSON.stringify(result).includes(Redacted.value(provider.secret))).toBe(false);
    expect(result).toMatchObject({ nodes: [{ geometry: { width: 320, height: 256 } }] });
    expect(provider.requests).toHaveLength(1);
  } finally {
    await client.close();
  }
});

test("a late response cannot populate a different file", async ({ page, provider }) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  await generate(page, "wait");
  await expect.poll(() => provider.requests.length).toBe(1);
  await button(page, "New document").click();
  await expect(bar(page)).toBeHidden();
  provider.release();
  await page.keyboard.press("Control+Shift+i");
  await expect(bar(page)).toContainText("Your account is charged");
  await expect(roots(page)).toHaveCount(0);
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(0);
});

test("edits made during a paid request do not discard its artwork", async ({ page, provider }) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  await generate(page, "wait");
  await expect.poll(() => provider.requests.length).toBe(1);
  await button(page, "Rectangle").click();
  await page.mouse.move(500, 200);
  await page.mouse.down();
  await page.mouse.move(600, 300);
  await page.mouse.up();
  await expect(roots(page)).toHaveCount(1);
  provider.release();
  await expect(roots(page)).toHaveCount(2);
  await button(page, "Undo").click();
  await expect(roots(page)).toHaveCount(1);
});

test("MCP places paid artwork on a file that changed meanwhile, and refuses without a key", async ({
  page,
  provider,
}) => {
  const { client } = await enable(page, true);
  const request = { prompt: "wait", model: imagePack[0] };

  try {
    await page.keyboard.press("Escape");
    const refused = await client.callTool({ name: "generate_image", arguments: request });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.structuredContent)).toContain("Connect an OpenRouter key first.");
    expect(provider.requests).toHaveLength(0);
    await connect(page, provider.secret);
    await button(page, "Close artwork bar").click();
    page.once("dialog", (dialog) => void dialog.accept());
    const result = invoke(client, "generate_image", request);
    await expect.poll(() => provider.requests.length).toBe(1);
    await button(page, "Rectangle").click();
    await page.mouse.move(500, 200);
    await page.mouse.down();
    await page.mouse.move(600, 300);
    await page.mouse.up();
    await expect(roots(page)).toHaveCount(1);
    provider.release();
    expect(await result).toMatchObject({ nodes: [{ geometry: { width: 320, height: 256 } }] });
    await expect(roots(page)).toHaveCount(2);
  } finally {
    await client.close();
  }
});

const created = Schema.decodeUnknownSync(
  Schema.Struct({ nodes: Schema.NonEmptyArray(Schema.Struct({ id: Schema.String })) }),
);

const layer = (page: Page, id: string) => page.locator('.camera [data-id="' + id + '"]');

const image = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).backgroundImage);

/** Ask for paid artwork. The caller decides when the provider answers. */
function requestPaid(page: Page, client: Client, targetNodeId?: string) {
  page.once("dialog", (dialog) => void dialog.accept());

  return client.callTool({
    name: "generate_image",
    arguments: { prompt: "wait", model: imagePack[0], targetNodeId },
  });
}

/** Give the selected layer another image, as a teammate could while a request runs. */
async function paintImage(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 30;
    const context = canvas.getContext("2d");

    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#b0327a";
    context.fillRect(0, 0, 40, 30);

    return canvas.toDataURL();
  });

  await page.getByLabel("Image fill file").setInputFiles({
    name: "newer.png",
    mimeType: "image/png",
    buffer: Buffer.from(url.split(",")[1] ?? "", "base64"),
  });
  await expect(button(page, "Replace image").locator("img")).toHaveAttribute("src", url);
}

test("MCP refuses a component instance before asking or paying", async ({ page, provider }) => {
  const box = { x: 0, y: 0, width: 200, height: 120 };
  const card = { ...newLayer(LayerId.make("card"), "Frame", box), fill: "#ffedcd" };

  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "cards.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        version: 2,
        name: "Cards",
        activePageId: "main",
        pages: [
          {
            id: "main",
            name: "Main",
            layers: [
              { ...card, componentId: "card" },
              { ...card, id: "copy", x: 300, instanceOf: "card" },
            ],
          },
        ],
      }),
    ),
  });
  await expect(roots(page)).toHaveCount(2);
  await connect(page, provider.secret);
  await button(page, "Close artwork bar").click();
  const { client } = await enable(page, true);
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked++;
    void dialog.accept();
  });

  try {
    await page.keyboard.press("Escape");

    const refusals = await Promise.all(
      [
        { model: imagePack[0], format: "png" },
        { model: "recraft/recraft-v4.1-vector", format: "svg" },
      ].map((request) =>
        client.callTool({
          name: "generate_image",
          arguments: { prompt: "live", targetNodeId: "copy", ...request },
        }),
      ),
    );

    for (const refused of refusals) {
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.structuredContent)).toContain("component instance");
    }

    expect(asked).toBe(0);
    expect(provider.requests).toHaveLength(0);
    // The main component can hold the child, and its instance follows.
    await invoke(client, "generate_image", {
      prompt: "live",
      model: imagePack[0],
      targetNodeId: "card",
    });
    expect(provider.requests).toHaveLength(1);
    await expect(page.locator('.camera [data-kind="Rectangle"]')).toHaveCount(2);
  } finally {
    await client.close();
  }
});

test("MCP adds paid artwork as a new layer when its target changed or is gone", async ({
  page,
  provider,
}) => {
  await connect(page, provider.secret);
  await button(page, "Close artwork bar").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const [first] = created(await invoke(client, "generate_image", { prompt: "forest" })).nodes;

    // Without a concurrent change, the artwork replaces its own source image.
    const replacing = requestPaid(page, client, first.id);
    await expect.poll(() => provider.requests.length).toBe(1);
    provider.release();
    const replaced = await replacing;
    expect(replaced.structuredContent).toMatchObject({ nodes: [{ id: first.id }] });
    expect(replaced.structuredContent).not.toHaveProperty("note");
    await expect(roots(page)).toHaveCount(1);

    // Another image arrives on the same layer.
    const changed = requestPaid(page, client, first.id);
    await expect.poll(() => provider.requests.length).toBe(2);
    await invoke(client, "generate_image", { prompt: "ocean", targetNodeId: first.id });
    const newer = await image(layer(page, first.id));
    provider.release();
    const beside = await changed;
    expect(beside.isError).toBe(false);
    expect(beside.structuredContent).toMatchObject({
      note: expect.stringContaining("added as a new layer"),
      nodes: [{ parent: null, geometry: { width: 320, height: 256 } }],
    });
    expect(await image(layer(page, first.id))).toBe(newer);
    await expect(roots(page)).toHaveCount(2);

    // The layer is deleted.
    const orphaned = requestPaid(page, client, first.id);
    await expect.poll(() => provider.requests.length).toBe(3);
    await invoke(client, "delete_nodes", { nodeIds: [first.id] });
    provider.release();
    const kept = await orphaned;
    expect(kept.isError).toBe(false);
    expect(kept.structuredContent).toMatchObject({
      note: expect.stringContaining("added as a new layer"),
    });
    await expect(roots(page)).toHaveCount(2);

    // A plain frame gains an image that the request never saw.
    const [board] = created(
      await invoke(client, "create_artboard", {
        name: "Board",
        styles: { width: 300, height: 200 },
      }),
    ).nodes;

    const inside = requestPaid(page, client, board.id);
    await expect.poll(() => provider.requests.length).toBe(4);
    await button(page, "Board").click();
    await paintImage(page);
    const painted = await image(layer(page, board.id));
    expect(painted).toContain("data:image/");
    provider.release();
    expect((await inside).structuredContent).toMatchObject({ nodes: [{ parent: board.id }] });
    expect(await image(layer(page, board.id))).toBe(painted);
  } finally {
    await client.close();
  }
});

test("the bar keeps a newer image and adds the paid cutout beside it", async ({
  page,
  provider,
}) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  await generate(page, "blocks");
  await expect(roots(page)).toHaveCount(1);
  await button(page, "Image tools").click();
  await button(page, "Remove background").click();
  provider.hold();
  await bar(page).getByRole("button", { name: "Remove", exact: true }).click();
  await expect.poll(() => provider.requests.length).toBe(2);
  await paintImage(page);
  const newer = await background(page);
  provider.release();
  await expect(roots(page)).toHaveCount(2);
  expect(await background(page)).toBe(newer);
  await expect(bar(page)).toContainText("added as a new layer");
});

test("switching pages does not discard paid artwork", async ({ page, provider }) => {
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  await generate(page, "wait");
  await expect.poll(() => provider.requests.length).toBe(1);
  await addPage(page);
  provider.release();
  await expect(roots(page)).toHaveCount(1);
  await button(page, "Close artwork bar").click();
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const result = requestPaid(page, client);
    await expect.poll(() => provider.requests.length).toBe(2);
    await button(page, "Page actions").click();
    await button(page, "Delete page").click();
    await expect(roots(page)).toHaveCount(0);
    provider.release();
    expect((await result).structuredContent).toMatchObject({
      note: expect.stringContaining("added as a new layer"),
    });
    await expect(roots(page)).toHaveCount(1);
  } finally {
    await client.close();
  }
});

test("only shapes that every chosen model supports can be paid for", async ({ page, provider }) => {
  await connect(page, provider.secret);
  const ratio = page.getByLabel("Artwork aspect ratio");
  const offered = ratio.locator("option");

  await model(page).selectOption({ label: "GPT Image Flare" });
  await ratio.selectOption("16:9");
  await model(page).selectOption({ label: "Compare 4 models" });
  await expect(offered).toHaveText(["1:1"]);
  await expect(ratio).toHaveValue("1:1");
  await model(page).selectOption({ label: "FLUX.2 Pro" });
  await expect(offered).toHaveText(["Model default"]);
  await generate(page, "shore");
  await expect(roots(page)).toHaveCount(1);
  expect(provider.requests[0]).not.toHaveProperty("aspect_ratio");
  await model(page).selectOption({ label: "GPT Image Flare" });
  await expect(ratio).toHaveValue("16:9");
  await button(page, "Close artwork bar").click();
  const { client } = await enable(page, true);
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked++;
    void dialog.accept();
  });

  try {
    await page.keyboard.press("Escape");

    const refusals = await Promise.all(
      [imagePack[2], ratioless].map((id) =>
        client.callTool({
          name: "generate_image",
          arguments: { prompt: "live", model: id, width: 1600, height: 900 },
        }),
      ),
    );

    expect(refusals.map((refused) => refused.isError)).toEqual([true, true]);
    expect(JSON.stringify(refusals[0]?.structuredContent)).toContain("does not support 16:9");
    expect(JSON.stringify(refusals[1]?.structuredContent)).toContain("chooses its own shape");
    expect(asked).toBe(0);
    expect(provider.requests).toHaveLength(1);
    await invoke(client, "generate_image", { prompt: "live", model: ratioless });
    await invoke(client, "generate_image", { prompt: "live", model: imagePack[2] });
    expect(asked).toBe(2);
    expect(provider.requests[1]).not.toHaveProperty("aspect_ratio");
    expect(provider.requests[2]?.aspect_ratio).toBe("1:1");
  } finally {
    await client.close();
  }
});

test("unavailable host still offers the offline generator", async ({ page, provider }) => {
  await page.route("**/api/artwork", (route) => route.fulfill({ status: 404, body: "" }));
  await button(page, "Create image").click();
  await expect(bar(page)).toContainText("local development server");
  await button(page, "Offline").click();
  await expect(page.getByRole("dialog", { name: "Generate artwork" })).toContainText(
    "Generated locally",
  );
  expect(provider.requests).toHaveLength(0);
});

test("the desktop app proves its session with a header, and the browser editor sends none", async ({
  page,
  provider,
}) => {
  const session = crypto.randomUUID();
  const sent: { readonly url: string; readonly authorization: string | undefined }[] = [];

  page.on("request", (request) => {
    if (request.url().includes("/api/artwork"))
      sent.push({ url: request.url(), authorization: request.headers().authorization });
  });

  await connect(page, provider.secret);
  expect(sent.length).toBeGreaterThan(1);
  expect(sent.every((call) => call.authorization === undefined)).toBe(true);
  sent.length = 0;

  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      await route.fulfill({
        response,
        body: html.replace("<head>", '<head><meta name="draftroom-desktop" content="1">'),
      });
    },
  );
  await page.routeWebSocket(/\/(desktop|mcp\/relay-tab)/, (socket) => {
    if (socket.url().includes("/desktop"))
      socket.send(JSON.stringify(DesktopEvent.cases.Ready.make({ fonts: [], recent: [] })));
  });
  await page.goto("about:blank");
  await page.goto("/#" + session);
  await page.keyboard.press("Control+Shift+i");
  await expect(bar(page)).toContainText("Your account is charged");
  expect(sent).not.toHaveLength(0);

  for (const { url, authorization } of sent) {
    expect(authorization).toBe("Bearer " + session);
    expect(url).not.toContain(session);
  }
});

/** Horizontal places on the canvas. */
const left = (locator: Locator) =>
  locator.evaluateAll((elements) =>
    elements.map((element) => Number.parseFloat(getComputedStyle(element).left)),
  );

test("pictures land on their own placeholders when later requests finish first", async ({
  page,
  provider,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });
  const places = page.getByTestId("image-placeholder");

  await generate(page, "wait: red lighthouse");
  await expect.poll(() => provider.requests.length).toBe(1);
  await generate(page, "wait: blue harbor");
  await expect.poll(() => provider.requests.length).toBe(2);
  await generate(page, "wait: green pier");
  await expect.poll(() => provider.requests.length).toBe(3);

  await expect(places).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("artwork-places-waiting.png") });

  const reserved = await left(places);

  // The placeholders stand side by side.
  expect((reserved[1] ?? 0) - (reserved[0] ?? 0)).toBeGreaterThanOrEqual(320);
  expect((reserved[2] ?? 0) - (reserved[1] ?? 0)).toBeGreaterThanOrEqual(320);

  provider.releasePrompt("wait: green pier");
  await expect(roots(page)).toHaveCount(1);
  expect(await left(roots(page))).toEqual([reserved[2]]);
  // The others stay where they were.
  expect(await left(places)).toEqual(reserved.slice(0, 2));
  await page.screenshot({ path: info.outputPath("artwork-places-last-first.png") });

  provider.releasePrompt("wait: red lighthouse");
  await expect(roots(page)).toHaveCount(2);
  provider.releasePrompt("wait: blue harbor");
  await expect(roots(page)).toHaveCount(3);
  await expect(places).toHaveCount(0);
  expect((await left(roots(page))).toSorted((a, b) => a - b)).toEqual(reserved);
  await page.screenshot({ path: info.outputPath("artwork-places-done.png") });
});

test("prompt stays usable during generation, multiple jobs run and cancel independently, and layers take short prompt names", async ({
  page,
  provider,
}, info) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await connect(page, provider.secret);
  await model(page).selectOption({ label: "GPT Image Flare" });

  // Start first slow generation: prompt stays filled and unlocked for a second generation.
  // A double click must not pay for the same artwork twice.
  await prompt(page).fill("wait: red lighthouse");
  await button(page, "Create").dblclick();
  await expect(bar(page).getByRole("listitem")).toHaveCount(1);
  await expect(prompt(page)).toBeEnabled();
  await expect(prompt(page)).toHaveValue("wait: red lighthouse");
  await expect(button(page, "Create")).toBeEnabled();

  // Edit the prompt and start a second concurrent generation.
  await generate(page, "wait: blue harbor boat");
  await expect.poll(() => provider.requests.length).toBe(2);

  const jobRows = bar(page).getByRole("listitem");
  await expect(jobRows).toHaveCount(2);
  await expect(jobRows.nth(0)).toContainText("Wait red lighthouse");
  await expect(jobRows.nth(1)).toContainText("Wait blue harbor boat");
  await page.screenshot({ path: info.outputPath("artwork-concurrent-1484x1066.png") });

  // Cancel only the first job; the second keeps running.
  await jobRows.nth(0).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(jobRows).toHaveCount(1);
  await expect(jobRows.nth(0)).toContainText("Wait blue harbor boat");

  // Releasing the canceled first request places nothing; releasing the second places its named layer.
  provider.releasePrompt("wait: red lighthouse");
  provider.releasePrompt("wait: blue harbor boat");
  await expect(jobRows).toHaveCount(0);
  await expect(roots(page)).toHaveCount(1);
  await expect(button(page, "Wait blue harbor boat")).toBeVisible();

  // A third generation also names its layer cleanly from the prompt.
  await generate(page, "a golden sea glass lantern on a pier");
  await expect(roots(page)).toHaveCount(2);
  await expect(button(page, "Golden sea glass lantern")).toBeVisible();
});
