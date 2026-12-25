import { fork, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf } from "@draftroom/core";
import { button, invoke } from "./mcp-client.ts";

async function connect(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(page, "MCP connection").click();
  await page.getByLabel("Allow edits to this file").check();
  await button(page, "Enable editing").click();
  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();

  const authorization = await page.evaluate(async () => {
    const token = await navigator.clipboard.readText();
    await navigator.clipboard.writeText("");

    return "Bearer " + token;
  });

  const client = new Client({ name: "desktop-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", page.url()), {
      requestInit: { headers: { authorization } },
    }),
  );

  return client;
}

test("offline desktop edits, saves, watches, loads local type and serves the live MCP document", async ({
  page,
}, info) => {
  const profile = info.outputPath("profile");
  await mkdir(profile, { recursive: true });

  if (!existsSync("dist/index.html")) execFileSync("pnpm", ["build"]);

  const child = fork(resolve("../desktop/src/main.ts"), ["--serve"], {
    env: { ...process.env, DRAFTROOM_PROFILE: profile },
    execArgv: [],
  });

  const stopped = new Promise<number | null>((done) => child.once("exit", done));
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  try {
    const url = await new Promise<URL>((done, reject) => {
      child.once("message", (message) => {
        const text = message instanceof Object ? "" : String(message);

        if (/^http:\/\/127\.0\.0\.1:\d+\/#[-a-f0-9]+$/.test(text)) done(new URL(text));
        else reject(new Error("Invalid desktop launch URL"));
      });
      child.once("exit", () => reject(new Error("Desktop quit before startup")));
    });

    await page.route("**/*", (route) => {
      const target = new URL(route.request().url());

      if (target.origin === url.origin || target.protocol === "data:") return route.continue();
      external.push(target.origin);

      return route.abort();
    });
    const file = info.outputPath("Mill.draftroom");
    const copy = info.outputPath("Proof.draftroom");
    const layer = newLayer(LayerId.make("sign"), "Text", { x: 0, y: 0, width: 240, height: 64 });

    const source = (name: string) =>
      JSON.stringify({
        version: 1,
        name,
        layers: [
          {
            ...layer,
            name: "Sign",
            fontSize: 30,
            text: "Mill WWW iii",
            widthSizing: { mode: "hug", min: null, max: null },
            typography: { ...typographyOf(layer), family: "local:Absent Mill Type" },
          },
        ],
      });

    await writeFile(file, source("Mill"));
    await page.goto(url.href);
    const menu = page.getByLabel("Draftroom menu");
    await expect(menu).toBeEnabled();
    const name = page.getByLabel("Document name");
    const status = page.locator("header .status");
    page.once("dialog", (dialog) => void dialog.accept(file));
    await button(page, "Open document").click();
    await expect(name).toHaveValue("Mill");
    await expect(page.getByText(/Missing font/)).toBeVisible();
    await button(page, "Sign").click();
    const type = page.getByRole("button", { name: "Font family", exact: true });
    const text = page.locator('[data-id="sign"]');
    const width = await text.evaluate((node) => node.getBoundingClientRect().width);

    await type.click();
    const search = page.getByRole("combobox", { name: "Search fonts" });
    await search.fill("Mono");

    let localOption = page
      .locator('[role="menuitemradio"][data-family^="local:"]')
      .filter({ hasText: /Liberation Mono|DejaVu Sans Mono|Courier New/ })
      .first();

    if ((await localOption.count()) === 0) {
      await search.fill("local:");
      localOption = page.locator('[role="menuitemradio"][data-family^="local:"]').first();
    }

    const local = await localOption.getAttribute("data-family");

    if (local === null) throw new Error("No installed test font");

    const font = page.waitForResponse(
      (response) => response.url().startsWith(url.origin + "/fonts/") && response.ok(),
    );

    await localOption.click();
    await font;
    await page.evaluate(async () => document.fonts.ready.then(() => true));
    await expect(page.getByText(/Missing font/)).toHaveCount(0);
    expect(await text.evaluate((node) => node.getBoundingClientRect().width)).not.toBe(width);
    await expect(status).toHaveText("Unsaved changes");
    await page.screenshot({ path: info.outputPath("local-type.png") });
    const download = page.waitForEvent("download");
    await button(page, "Download PNG").click();
    expect((await download).suggestedFilename()).toMatch(/\.png$/);
    page.once("dialog", (dialog) => void dialog.accept(copy));
    await menu.selectOption("Save As");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain(local);
    expect(await readFile(file, "utf8")).toBe(source("Mill"));
    await page.evaluate(() =>
      document.dispatchEvent(new CustomEvent("draftroom-command", { detail: "Zoom Reset" })),
    );
    await expect(button(page, "Actual size")).toHaveText("100%");
    await menu.selectOption("Zoom In");
    await expect(button(page, "Actual size")).toHaveText("125%");
    await menu.selectOption("Zoom Out");
    await expect(button(page, "Actual size")).toHaveText("100%");
    await name.fill("Mine");
    await name.press("Enter");
    await menu.selectOption("Undo");
    await expect(name).toHaveValue("Mill");
    await menu.selectOption("Redo");
    await expect(name).toHaveValue("Mine");
    await writeFile(copy, source("Outside"));
    await expect(button(page, "Keep mine")).toBeVisible();
    await page.screenshot({ path: info.outputPath("conflict.png") });
    await button(page, "Keep mine").click();
    await expect(button(page, "Keep mine")).toHaveCount(0);
    await expect(name).toHaveValue("Mine");
    expect(await readFile(copy, "utf8")).toBe(source("Outside"));
    await page.keyboard.press("Control+s");
    await expect(status).toHaveText("Saved");
    expect(await readFile(copy, "utf8")).toContain('"Mine"');
    await writeFile(copy, source("Revised"));
    await button(page, "Reload").click();
    await expect(name).toHaveValue("Revised");
    await menu.selectOption("New");
    await expect(name).toHaveValue("Untitled");
    await menu.selectOption(copy);
    await expect(name).toHaveValue("Revised");
    const client = await connect(page);

    try {
      expect(await invoke(client, "get_basic_info")).toMatchObject({
        document: { name: "Revised" },
      });
      await invoke(client, "set_text_content", {
        updates: [{ nodeId: "sign", html: "Live lettering" }],
      });
      await expect(text.locator(".copy")).toHaveText("Live lettering");
    } finally {
      await client.close();
    }

    await expect(status).toHaveText("Unsaved changes");
    const cancel = page.waitForEvent("dialog");
    const startNew = menu.selectOption("New");
    await (await cancel).dismiss();
    await startNew;
    await expect(name).toHaveValue("Revised");
    const beforeUnload = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const dialog = await beforeUnload;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
    await expect(name).toHaveValue("Revised");
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  } finally {
    if (child.connected) child.disconnect();
    expect(await stopped).toBe(0);
  }
});
