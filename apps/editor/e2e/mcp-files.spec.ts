import { LayerId, newLayer } from "@draftroom/core";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";
import { button, enable, invoke } from "./mcp-client.ts";
import { addPage, openFiles } from "./menu.ts";

const folder = Schema.decodeUnknownSync(Schema.Struct({ folderId: Schema.NonEmptyString }));

const file = Schema.decodeUnknownSync(Schema.Struct({ fileId: Schema.NonEmptyString }));

const current = Schema.decodeUnknownSync(Schema.Struct({ currentFileId: Schema.NonEmptyString }));

function saved(page: Page) {
  return page.evaluate(() => [
    localStorage.getItem("draftroom.document.v1"),
    localStorage.getItem("draftroom.files.v1"),
  ]);
}

async function openWharf(page: Page) {
  const frame = {
    ...newLayer(LayerId.make("pier"), "Frame", { x: 0, y: 0, width: 340, height: 216 }),
    name: "Private pier",
    fill: "#2f646a",
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "wharf.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Wharf", layers: [frame] })),
  });
  await expect(button(page, "Private pier")).toBeVisible();
}

async function refused(
  client: Client,
  name: string,
  args: Schema.JsonObject,
  code = "InvalidArguments",
) {
  const reply = await client.callTool({ name, arguments: args });
  expect(reply.isError).toBe(true);
  expect(reply.structuredContent).toEqual({ code });
}

async function checkCanvasPermissions(page: Page, write: boolean) {
  const { client } = await enable(page, write);

  try {
    const { tools } = await client.listTools();
    expect(tools.some((item) => item.name === "list_files")).toBe(false);
    expect(tools.some((item) => item.name === "list_resources")).toBe(false);
    expect(tools.some((item) => item.name === "open_file")).toBe(false);
    await refused(client, "list_files", {});
    await refused(client, "list_resources", {});
    await refused(client, "open_file", { fileId: "missing" });
    await refused(client, "create_folder", { name: "Rejected" });
    await refused(client, "create_file", { name: "Rejected" });
    await button(page, "Disconnect MCP").click();
    await page.keyboard.press("Escape");
  } finally {
    await client.close();
  }
}

test("Wharf file tokens and canvas tokens cannot cross scopes, and consent resets on disconnect", async ({
  page,
}, info) => {
  await openWharf(page);
  const original = await saved(page);

  await checkCanvasPermissions(page, false);
  await checkCanvasPermissions(page, true);

  await button(page, "MCP connection").click();
  const files = page.getByRole("checkbox", { name: "Manage personal files" });
  const edit = page.getByRole("checkbox", { name: "Allow edits to this file" });
  await edit.check();
  await files.check();
  await expect(edit).not.toBeChecked();
  await page.screenshot({ path: info.outputPath("wharf-opt-in.png") });
  await page.keyboard.press("Escape");
  const { client } = await enable(page, "files");

  try {
    const { tools } = await client.listTools();
    expect(
      tools.filter((item) => item.annotations?.readOnlyHint === true).map((item) => item.name),
    ).toEqual(["list_files", "list_resources"]);
    expect(tools.some((item) => item.name === "get_basic_info")).toBe(false);
    await expect(button(page, "MCP connection")).toHaveText("MCP · Files");
    await expect(page.getByRole("checkbox", { name: "Allow local font lookup" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("wharf-active.png") });
    const listing = await invoke(client, "list_files");
    expect(JSON.stringify(listing)).not.toContain("Private pier");
    await refused(client, "get_basic_info", {});
    await refused(client, "delete_nodes", { nodeIds: ["pier"] });
    await refused(client, "create_file", { name: "Unknown", layers: [] });
    await refused(client, "create_folder", { name: "  " });
    expect(await saved(page)).toEqual(original);
    await button(page, "Disconnect MCP").click();
    await expect(files).not.toBeChecked();
    await expect(button(page, "Enable MCP")).toBeVisible();
  } finally {
    await client.close();
  }
});

test("Wharf preserves IDs and contents across nested moves and independent archive restores", async ({
  page,
}, info) => {
  await openWharf(page);
  const { client } = await enable(page, "files");

  try {
    await page.keyboard.press("Escape");
    const { currentFileId } = current(await invoke(client, "list_files"));
    const parent = folder(await invoke(client, "create_folder", { name: "Harbor" }));
    const child = folder(await invoke(client, "create_folder", { name: "Cargo" }));
    const ticket = file(await invoke(client, "create_file", { name: "Manifest", ...child }));
    const map = file(await invoke(client, "create_file", { name: "Chart" }));
    await invoke(client, "move_file", { ...map, ...child });
    await invoke(client, "rename_file", { ...ticket, name: "Freight" });
    await invoke(client, "move_folder", { ...child, parentId: parent.folderId });
    await invoke(client, "rename_folder", { ...child, name: "Dispatch" });
    await invoke(client, "rename_file", { fileId: currentFileId, name: "Wharf 2" });
    await expect(page.getByLabel("Document name")).toHaveValue("Wharf 2");
    await button(page, "Undo").click();
    await expect(page.getByLabel("Document name")).toHaveValue("Wharf");
    const listing = await invoke(client, "list_files");
    expect(listing).toMatchObject({
      currentFileId,
      folders: [
        { ...parent, name: "Harbor" },
        { ...child, parentId: parent.folderId, name: "Dispatch" },
      ],
      files: expect.arrayContaining([
        expect.objectContaining({ ...ticket, ...child, name: "Freight" }),
        expect.objectContaining({ ...map, ...child, name: "Chart" }),
      ]),
    });
    await invoke(client, "move_file", { fileId: currentFileId, ...child });
    const before = await saved(page);
    await refused(client, "archive_folder", parent, "CurrentFile");
    await refused(client, "archive_file", { fileId: currentFileId }, "CurrentFile");
    await refused(client, "move_folder", { ...parent, parentId: child.folderId }, "InvalidFolder");
    await refused(client, "move_file", { ...ticket, folderId: "missing" }, "FolderNotFound");
    expect(await saved(page)).toEqual(before);
    await invoke(client, "move_file", { fileId: currentFileId, folderId: null });
    await invoke(client, "archive_file", ticket);
    await invoke(client, "archive_folder", parent);
    const archived = await saved(page);
    const visible = await invoke(client, "list_files");
    expect(visible).toMatchObject({ folders: [] });
    expect(JSON.stringify(visible)).not.toContain("Freight");
    expect(JSON.stringify(visible)).not.toContain("Chart");
    expect(await invoke(client, "list_files", { includeArchived: true })).toMatchObject({
      folders: [
        { ...parent, archived: true, archivedDirectly: true },
        { ...child, archived: true, archivedDirectly: false },
      ],
      files: expect.arrayContaining([
        expect.objectContaining({ ...map, archived: true, archivedDirectly: false }),
        expect.objectContaining({ ...ticket, archived: true, archivedDirectly: true }),
      ]),
    });
    await refused(client, "restore_file", ticket, "Archived");
    await refused(client, "move_file", { ...map, folderId: null }, "Archived");
    await refused(client, "rename_folder", { ...child, name: "Denied" }, "Archived");
    await refused(client, "create_file", { ...child, name: "Denied" }, "Archived");
    expect(await saved(page)).toEqual(archived);
    await openFiles(page);
    await page.getByText(/Archived items/).click();
    await expect(button(page, "Restore folder Harbor")).toBeVisible();
    await expect(button(page, "Restore file Freight")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("wharf-archive.png") });
    await refused(client, "restore_folder", parent, "EditorBusy");
    await page.keyboard.press("Escape");
    await invoke(client, "restore_folder", parent);
    expect(JSON.stringify(await invoke(client, "list_files"))).not.toContain("Freight");
    await invoke(client, "restore_file", ticket);
    expect(await invoke(client, "list_files")).toEqual(listing);
    await invoke(client, "archive_folder", child);
  } finally {
    await client.close();
  }

  await page.reload();
  await openFiles(page);
  await page.getByText(/Archived items/).click();
  await button(page, "Restore folder Dispatch").click();
  await button(page, "Harbor").click();
  await button(page, "Dispatch").click();
  await expect(button(page, "Open Chart")).toBeVisible();
  await expect(button(page, "Open Freight")).toBeVisible();
  await page.screenshot({ path: info.outputPath("wharf-restored.png") });
  await button(page, "Open Freight").click();
  await expect(page.getByLabel("Document name")).toHaveValue("Freight");
});

test("Wharf keeps local undo inside the active file when prior files become archived", async ({
  page,
}) => {
  await openWharf(page);
  const { client } = await enable(page, "files");

  try {
    await page.keyboard.press("Escape");
    const { currentFileId } = current(await invoke(client, "list_files"));
    const parent = folder(await invoke(client, "create_folder", { name: "Archive test" }));
    await invoke(client, "move_file", { fileId: currentFileId, ...parent });
    await button(page, "New document").click();
    const createdName = await page.getByLabel("Document name").inputValue();
    expect(createdName).toMatch(/^[A-Z][a-z]+ [a-z]+$/);
    await addPage(page);
    await invoke(client, "archive_folder", parent);
    await button(page, "Undo").click();
    await expect(button(page, "Undo")).toBeDisabled();
    await expect(page.getByLabel("Document name")).toHaveValue(createdName);
    await invoke(client, "restore_folder", parent);
    await invoke(client, "archive_file", { fileId: currentFileId });
    await openFiles(page);
    const search = page.getByRole("searchbox");
    await search.fill("Wharf");
    await expect(button(page, "Open Wharf")).toHaveCount(0);
    await search.fill("");
    await page.getByText(/Archived items/).click();
    await button(page, "Restore file Wharf").click();
    await button(page, "Archive test").click();
    await button(page, "Open Wharf").click();
    await expect(button(page, "Private pier")).toBeVisible();
    expect(current(await invoke(client, "list_files")).currentFileId).toBe(currentFileId);
  } finally {
    await client.close();
  }
});

test("Wharf reports storage failures without publishing an unsaved file or a rename", async ({
  page,
}) => {
  await openWharf(page);
  const { client } = await enable(page, "files");

  try {
    await page.keyboard.press("Escape");
    const listing = await invoke(client, "list_files");
    const { currentFileId } = current(listing);
    const before = await saved(page);
    await page.evaluate(() => {
      const save = localStorage.setItem.bind(localStorage);
      Storage.prototype.setItem = function (key, value) {
        if (key === "draftroom.files.v1" || key === "draftroom.document.v1")
          throw new DOMException("Full", "QuotaExceededError");
        save(key, value);
      };
    });
    await refused(client, "create_file", { name: "Not saved" }, "SaveFailed");
    await refused(
      client,
      "rename_file",
      { fileId: currentFileId, name: "Not renamed" },
      "SaveFailed",
    );
    expect(await invoke(client, "list_files")).toEqual(listing);
    expect(await saved(page)).toEqual(before);
    await expect(page.getByLabel("Document name")).toHaveValue("Wharf");
  } finally {
    await client.close();
  }
});
