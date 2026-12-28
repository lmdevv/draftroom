import { expect, test, type Page } from "@playwright/test";
import { Redacted } from "effect";
import {
  ColorTokenId,
  fromSheet,
  LayerId,
  newLayer,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { canvasLayer, selectLayer } from "./color-picker-page.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const brandId = ColorTokenId.make("brand");

const accentId = ColorTokenId.make("accent");

const cardId = LayerId.make("card");

const design: DesignFile = {
  ...fromSheet({
    version: 1,
    name: "ColorTokenRoom",
    layers: [
      {
        ...newLayer(cardId, "Rectangle", { x: 40, y: 40, width: 220, height: 140 }),
        name: "Card",
        fill: "#f8fafc",
        fillEnabled: true,
        fillOpacity: 1,
        fillStack: {
          above: [{ fill: "#38bdf8", fillEnabled: true, fillOpacity: 1 }],
          below: [{ fill: "#fbbf24", fillEnabled: true, fillOpacity: 1 }],
        },
        border: { width: 2, color: "#0ea5e9", style: "solid" },
        outline: { width: 2, offset: 4, color: "#6366f1", style: "solid" },
      },
    ] satisfies readonly Layer[],
  }),
  colorTokens: [
    { id: brandId, name: "Brand Blue", value: "#2563eb" },
    { id: accentId, name: "Signal Coral", value: "#e11d48" },
  ],
};

let removeDb: (() => Promise<void>) | undefined;

let server: CollabServer;

let ann: Page;

let bob: Page;

test.beforeAll(async () => {
  const { dbPath, remove } = await createE2eDb();
  removeDb = remove;
  server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
});

test.afterAll(async () => {
  await server.close();
  await removeDb?.();
});

test.beforeEach(async ({ browser }) => {
  const room = await server.createRoom({ design });

  const join = async (name: string) => {
    const context = await browser.newContext({ viewport: { width: 1484, height: 1066 } });
    const page = await context.newPage();

    const invite = new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      name,
      color: "#6346ed",
    });

    await page.goto("/#" + invite.toString());
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

    return page;
  };

  [ann, bob] = await Promise.all([join("Ann"), join("Bob")]);
});

test.afterEach(async () => {
  await Promise.all([ann.context().close(), bob.context().close()]);
});

async function linkToken(page: Page, controlLabel: string, optionName: string) {
  const trigger = button(page, controlLabel);
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  await page.getByRole("menuitem", { name: optionName }).click();
}

test("two browsers converge on concurrent color-token linking, fill reorder, token edit, local undo, and token delete/undo", async () => {
  // Ann links Page fill to Brand Blue before going offline.
  await ann.keyboard.press("Escape");
  await linkToken(ann, "Page token", "Brand Blue");
  await expect(button(ann, "Page token")).toHaveAttribute("data-token-id", brandId);
  await bob.keyboard.press("Escape");
  await expect(button(bob, "Page token")).toHaveAttribute("data-token-id", brandId, {
    timeout: 10_000,
  });

  await selectLayer(ann, "Card");
  await selectLayer(bob, "Card");

  // Go offline on both browsers so edits happen strictly concurrently.
  await Promise.all([ann.context().setOffline(true), bob.context().setOffline(true)]);
  await expect(ann.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });
  await expect(bob.locator('[data-collab-status="offline"]')).toBeVisible({ timeout: 10_000 });

  // Ann links extra solid fill 1 to Signal Coral, links border to Brand Blue, and edits Brand Blue to #16a34a.
  await button(ann, "Edit fill 1").click();
  await linkToken(ann, "Fill token", "Signal Coral");
  await linkToken(ann, "Border token", "Brand Blue");
  await ann
    .locator(".ct-linked", { has: button(ann, "Border token") })
    .getByRole("button", { name: "Edit color token", exact: true })
    .click();
  await field(ann, "Token hex").fill("#16a34a");
  await field(ann, "Token hex").press("Enter");
  await button(ann, "Save token").click();

  // Bob concurrently reorders fill 3 up and links Outline to Brand Blue.
  await button(bob, "Move fill 3 up").click();
  await linkToken(bob, "Outline token", "Brand Blue");

  // Reconnect both peers and wait for full convergence.
  await Promise.all([ann.context().setOffline(false), bob.context().setOffline(false)]);

  await Promise.all(
    [ann, bob].map(async (peer) => {
      await expect(peer.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 15_000 });
      await expect(button(peer, "Border token")).toHaveAttribute("data-token-id", brandId);
      await expect(button(peer, "Outline token")).toHaveAttribute("data-token-id", brandId);
      await expect(canvasLayer(peer, "Card")).toHaveCSS("border-top-color", "rgb(22, 163, 74)");
      await expect(canvasLayer(peer, "Card")).toHaveCSS("outline-color", "rgb(22, 163, 74)");
      await expect(peer.locator(".fill-rows .fill-label").nth(0)).toHaveText("#E11D48");
      await expect(peer.locator(".fill-rows .fill-label").nth(1)).toHaveText("#FBBF24");
      await expect(peer.getByText("Edit could not be synced")).toHaveCount(0);
    }),
  );

  // Local undo on Bob reverts only Bob's outline link without reverting Ann's border link or token edit!
  await button(bob, "Undo").click();

  await Promise.all(
    [ann, bob].map(async (peer) => {
      await expect(button(peer, "Outline token")).not.toHaveAttribute("data-token-id");
      await expect(button(peer, "Border token")).toHaveAttribute("data-token-id", brandId);
      await expect(canvasLayer(peer, "Card")).toHaveCSS("border-top-color", "rgb(22, 163, 74)");
    }),
  );

  // Ann deletes Brand Blue -> both peers keep resolved color and drop links; Ann undoes -> links return!
  await button(ann, "Border token").scrollIntoViewIfNeeded();
  await ann
    .locator(".ct-linked", { has: button(ann, "Border token") })
    .getByRole("button", { name: "Edit color token", exact: true })
    .click();
  await button(ann, "Delete color token").click();

  await Promise.all(
    [ann, bob].map(async (peer) => {
      await expect(button(peer, "Border token")).not.toHaveAttribute("data-token-id");
      await expect(canvasLayer(peer, "Card")).toHaveCSS("border-top-color", "rgb(22, 163, 74)");
    }),
  );

  await button(ann, "Undo").click();

  await Promise.all(
    [ann, bob].map(async (peer) => {
      await expect(button(peer, "Border token")).toHaveAttribute("data-token-id", brandId);
      await expect(canvasLayer(peer, "Card")).toHaveCSS("border-top-color", "rgb(22, 163, 74)");
    }),
  );
});
