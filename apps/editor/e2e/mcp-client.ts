import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readDesign, type DesignFile } from "@draftroom/core";
import { expect, type Page } from "@playwright/test";
import { Effect, Redacted, type Schema } from "effect";

export function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

export async function enable(page: Page, permissionMode: boolean | "files" = false) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.bringToFront();
  await button(page, "MCP connection").click();
  const permission = page.getByRole("checkbox", { name: "Allow edits to this file" });
  await expect(permission).not.toBeChecked();

  const files = page.getByRole("checkbox", { name: "Manage personal files" });
  await expect(files).not.toBeChecked();

  if (permissionMode === "files") {
    await files.check();
    await button(page, "Enable file management").click();
  } else {
    if (permissionMode) await permission.check();
    await button(page, permissionMode ? "Enable editing" : "Enable MCP").click();
  }

  await button(page, "Copy token").click();
  await expect(page.getByText(/token copied/i)).toBeVisible();
  const secret = Redacted.make(await page.evaluate(() => navigator.clipboard.readText()));
  await page.evaluate(() => navigator.clipboard.writeText(""));
  const url = new URL("/mcp", page.url());

  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: "Bearer " + Redacted.value(secret) } },
  });

  const client = new Client({ name: "draftroom-fixture", version: "1.0.0" });
  await client.connect(transport);

  return { client, secret };
}

export async function invoke(client: Client, name: string, args: Schema.JsonObject = {}) {
  const reply = await client.callTool({ name, arguments: args });
  expect(reply.isError, JSON.stringify(reply.structuredContent)).toBe(false);

  return reply.structuredContent;
}

/** Open a file the way a user would and wait until its first layer is listed. */
export async function openDesign(page: Page, design: DesignFile) {
  const first = design.pages[0].layers[0];

  if (first === undefined) throw new Error("The fixture needs a layer to wait for");

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: design.name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(button(page, first.name)).toBeVisible();
}

/** Run steps that share one page one after another. */
export function inOrder<T>(items: readonly T[], step: (item: T) => Promise<void>) {
  return Effect.runPromise(
    Effect.forEach(items, (item) => Effect.promise(() => step(item)), { discard: true }),
  );
}

export function savedText(page: Page) {
  return page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
}

/** Read the saved document through the same decoder as the editor. */
export async function savedDesign(page: Page) {
  return Effect.runPromise(readDesign((await savedText(page)) ?? ""));
}
