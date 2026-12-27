import { expect, test, type Browser, type Page } from "@playwright/test";
import { Redacted } from "effect";
import type { DesignFile } from "@draftroom/core";
import { startCollabServer } from "@draftroom/server";
import { createE2eDb } from "./collab-fixture.ts";
import { showTab } from "./menu.ts";
import {
  button,
  fewTokens,
  field,
  makeBoardDoc,
  mod,
  themePanel,
  tokenRow,
  tokenWindow,
  viewport,
} from "./theme-tab-fixture.ts";

const colorOf = ["#6346ed", "#0f9d7a"];

/** Open the Theme tab of a room in one browser window per person. */
async function joinRoom(browser: Browser, design: DesignFile) {
  const db = await createE2eDb();
  const server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath: db.dbPath });
  const room = await server.createRoom({ design });

  // What the room sends while it is held, so that both people act before either sees the other.
  let held: (() => void)[] | undefined;

  const people = await Promise.all(
    colorOf.map(async (color, index) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();

      await page.routeWebSocket(/\/ws\?/, (socket) => {
        socket.connectToServer().onMessage((message) => {
          if (held === undefined) socket.send(message);
          else held.push(() => socket.send(message));
        });
      });

      const link = new URLSearchParams({
        room: room.roomId,
        token: Redacted.value(room.editorToken),
        server: server.wsUrl,
        name: "Person " + String(index + 1),
        color,
      });

      await page.goto("/#" + link.toString());
      await expect(page.locator('[data-collab-status="synced"]')).toBeVisible();
      await showTab(page, "Theme");

      return { context, page };
    }),
  );

  const [first, second] = people;

  if (first === undefined || second === undefined) throw new Error("Expected two people");

  return {
    a: first.page,
    b: second.page,
    /** Both people do this before either of them hears about the other. */
    atOnce: async (act: (page: Page) => Promise<void>) => {
      held = [];
      await Promise.all(people.map(({ page }) => act(page)));
      const messages = held;
      held = undefined;

      for (const deliver of messages) deliver();
    },
    close: async () => {
      await Promise.all(people.map(({ context }) => context.close()));
      await server.close();
      await db.remove();
    },
  };
}

/** Rows with a color, as this person sees them. */
const colors = (page: Page) =>
  themePanel(page)
    .locator('.theme-token-row[data-token-kind="color"]')
    .evaluateAll((rows) =>
      rows.map(
        (row) =>
          (row.querySelector(".theme-token-name")?.textContent ?? "") +
          " " +
          getComputedStyle(row.querySelector(".theme-token-swatch") ?? row).backgroundColor,
      ),
    );

/** Paste with an event of its own, since both windows share the clipboard of one browser. */
const paste = (page: Page, text: string) =>
  tokenRow(page, "beta").evaluate((row, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    row.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);

const count = (page: Page) => page.getByTestId("token-count");

test("two people add, duplicate, edit and undo tokens in one room", async ({ browser }) => {
  const { a, b, atOnce, close } = await joinRoom(browser, makeBoardDoc(fewTokens));

  try {
    // One person renames a token while the other one changes its color.
    await tokenRow(a, "alpha").click();
    await tokenRow(b, "alpha").click();
    await field(b, "Token name").fill("renamed");
    await button(b, "Close token editor").click();
    await expect(tokenRow(a, "renamed")).toBeVisible();
    await field(a, "Token value hex").fill("#00aa00");
    await button(a, "Close token editor").click();
    await expect.poll(() => colors(b)).toContain("renamed rgb(0, 170, 0)");
    await expect.poll(() => colors(a)).toContain("renamed rgb(0, 170, 0)");

    // Both paste a token with the same name at once.
    await atOnce(async (page) => {
      await paste(page, page === a ? "--color-brand: #ff0000" : "--color-brand: #0000ff");
      await expect(count(page)).toHaveText("6 tokens");
    });
    await expect(count(a)).toHaveText("7 tokens");
    await expect(count(b)).toHaveText("7 tokens");
    // The room numbers one of the two names. Which one depends on their random IDs.
    const pasted = (await colors(a)).slice(-2);
    expect(await colors(b)).toEqual(await colors(a));
    const colorPart = / rgb.*$/;
    expect(new Set(pasted.map((row) => row.replace(colorPart, "")))).toEqual(
      new Set(["brand", "brand 2"]),
    );
    expect(new Set(pasted.map((row) => colorPart.exec(row)?.[0]))).toEqual(
      new Set([" rgb(0, 0, 255)", " rgb(255, 0, 0)"]),
    );
    await button(a, "Undo").click();
    await expect(count(b)).toHaveText("6 tokens");
    expect((await colors(b)).at(-1)).toBe("brand rgb(0, 0, 255)");

    // Both duplicate the same token at once.
    await atOnce(async (page) => {
      await tokenRow(page, "gamma").focus();
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press(mod + "+d");
      await expect(count(page)).toHaveText("7 tokens");
    });
    await expect(count(a)).toHaveText("8 tokens");
    await expect(count(b)).toHaveText("8 tokens");
    await expect(tokenRow(a, "beta 2")).toBeVisible();
    await expect(tokenRow(a, "beta 2 2")).toBeVisible();
    await button(b, "Undo").click();
    await expect(count(a)).toHaveText("7 tokens");
    await expect(count(b)).toHaveText("7 tokens");
    await expect(tokenRow(a, "beta 2")).toBeVisible();

    // A token deleted under an open window does not hold the window.
    await tokenRow(a, "gamma").click();
    await field(a, "Token name").fill("lost");
    await tokenRow(b, "gamma").click({ button: "right" });
    await b.getByRole("menuitem", { name: "Delete", exact: true }).click();
    await expect(count(a)).toHaveText("6 tokens");
    await a.keyboard.press("Escape");
    await expect(tokenWindow(a)).toHaveCount(0);
    await expect(a.getByText("“gamma” was deleted. Your change was not saved.")).toBeVisible();
  } finally {
    await close();
  }
});

test("two people press the starter theme at once and get one theme", async ({ browser }) => {
  const { a, b, atOnce, close } = await joinRoom(browser, makeBoardDoc());
  const pages = [a, b];

  const expectCount = (text: string) =>
    Promise.all(pages.map((page) => expect(page.getByTestId("token-count")).toHaveText(text)));

  try {
    await atOnce(async (page) => {
      await button(page, "Use starter theme").click();
      await expect(page.getByTestId("token-count")).toHaveText("84 tokens");
    });
    await expectCount("84 tokens");
    await Promise.all(pages.map((page) => expect(tokenRow(page, "gray-50")).toBeVisible()));

    // The theme is one shared thing. Undo takes it from both, and either can add it again.
    await button(a, "Undo").click();
    await expectCount("No tokens");
    await button(b, "Use starter theme").click();
    await expectCount("84 tokens");
  } finally {
    await close();
  }
});
