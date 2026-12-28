import { Redacted, Schema } from "effect";
import { fromSheet, LayerId, newLayer, RoomId, type Layer } from "@draftroom/core";
import { startCollabServer, type CollabServer } from "@draftroom/server";
import { expect, test, type Page } from "@playwright/test";
import { openFromLibrary } from "./file-library.ts";
import { inTurn } from "./in-turn.ts";
import { createE2eDb } from "./collab-fixture.ts";

const decodeCreatedRoom = Schema.decodeUnknownSync(
  Schema.Struct({
    roomId: RoomId,
    sessionToken: Schema.NonEmptyString,
    shareLink: Schema.Struct({ token: Schema.NonEmptyString }),
  }),
);

const decodeSharing = Schema.decodeUnknownSync(
  Schema.Struct({ shareLink: Schema.Struct({ token: Schema.NonEmptyString }) }),
);

function box(name: string, index = 0): Layer {
  return {
    ...newLayer(LayerId.make(name), "Rectangle", { x: index * 60, y: 0, width: 40, height: 40 }),
    name: name.toUpperCase(),
    fill: "#94a3b8",
  };
}

const row = (page: Page, name: string) => page.locator(`[data-row="${name}"]`);

const address = (page: Page) =>
  page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.hash.slice(1))));

const status = (page: Page) => page.locator("output.status");

async function openFile(page: Page, name: string, layers: readonly Layer[]) {
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: name + ".json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name, layers })),
  });
}

/** Paste an address into the open tab, which keeps the page and only changes its fragment. */
const paste = (page: Page, hash: string) =>
  page.evaluate((next) => {
    window.location.href = window.location.pathname + next;
  }, hash);

const synced = (page: Page) =>
  expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 10_000 });

/** Longer than the address waits between two changes. */
const settle = (page: Page) => page.waitForTimeout(700);

test("a file opened just before a reload is the one that comes back", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "First", [box("a1")]);
  await expect(row(page, "a1")).toBeVisible();
  await settle(page);
  // The browser reads the address of a reload before the page can change it to the new file.
  await page.evaluate(() => {
    window.history.replaceState = () => undefined;
  });
  await openFile(page, "Second", [box("b1"), box("b2", 1)]);
  await row(page, "b2").click();
  await page.reload();
  await expect(row(page, "b2")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "a1")).toHaveCount(0);

  // Nothing is left of the first reload.
  await page.evaluate(() => sessionStorage.clear());
  await openFile(page, "First", [box("a1")]);
  await expect(row(page, "a1")).toBeVisible();
  await page.reload();
  await expect(row(page, "a1")).toBeVisible();
});

test("a file that finishes opening during a reload is open afterwards", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "First", [box("a1")]);
  await expect(row(page, "a1")).toBeVisible();
  await settle(page);

  // The old page still runs until the browser has the new one, and can open a file until then.
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      await page.waitForTimeout(2000);
      await route.continue();
    },
  );
  await page.evaluate(
    (text) => {
      window.addEventListener("beforeunload", () => {
        const input = document.querySelector<HTMLInputElement>('input[aria-label="Open file"]');
        const files = new DataTransfer();
        files.items.add(new File([text], "Second.json", { type: "application/json" }));

        if (input === null) return;
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    },
    JSON.stringify({ version: 1, name: "Second", layers: [box("b1")] }),
  );
  await page.reload();
  await expect(row(page, "b1")).toBeVisible();
  await settle(page);
  await expect(row(page, "a1")).toHaveCount(0);
  await row(page, "b1").click();
  await expect.poll(async () => (await address(page)).node).toBe("b1");
});

test("a selection during a reload is selected afterwards", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "Late", [box("d1"), box("d2", 1)]);
  await row(page, "d1").click();
  await settle(page);
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      await page.waitForTimeout(1500);
      await route.continue();
    },
  );
  await page.evaluate(() => {
    window.addEventListener("beforeunload", () =>
      setTimeout(() => document.querySelector<HTMLElement>('[data-row="d2"]')?.click(), 100),
    );
  });
  await page.reload();
  await expect(row(page, "d2")).toHaveAttribute("aria-pressed", "true");
});

test("a reload without a goodbye does not use what an earlier one kept", async ({ page }) => {
  // A browser that stops a tab sends it no events.
  await page.addInitScript(() => {
    for (const type of ["beforeunload", "pagehide"])
      window.addEventListener(type, (event) => {
        if (document.documentElement.dataset.stopped === "true") event.stopImmediatePropagation();
      });
  });
  await page.goto("/");
  await openFile(page, "Stopped", [box("k1"), box("k2", 1)]);
  await row(page, "k1").click();
  await expect.poll(async () => (await address(page)).node).toBe("k1");
  await settle(page);
  await page.evaluate(() => {
    window.history.replaceState = () => undefined;
  });
  await row(page, "k2").click();
  await page.reload();
  await expect(row(page, "k2")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await address(page)).node).toBe("k2");
  await settle(page);
  await row(page, "k1").click();
  await expect.poll(async () => (await address(page)).node).toBe("k1");
  await page.evaluate(() => {
    document.documentElement.dataset.stopped = "true";
  });
  await page.reload();
  await expect(row(page, "k1")).toHaveAttribute("aria-pressed", "true");
});

test("a quick selection before a reload is selected again", async ({ page }) => {
  await page.goto("/");
  const names = ["r0", "r1", "r2", "r3", "r4", "r5"];
  await openFile(page, "Rapid", names.map(box));

  await inTurn(["r5", "r4"], async (last) => {
    await settle(page);
    await page.evaluate(
      (order) => {
        // As a browser that refuses more changes, so the reload starts from an older address.
        window.history.replaceState = () => undefined;

        for (const name of order)
          document.querySelector<HTMLElement>(`[data-row="${name}"]`)?.click();
      },
      [...names, last],
    );
    await expect(row(page, last)).toHaveAttribute("aria-pressed", "true");
    expect((await address(page)).node).not.toBe(last);
    await page.reload();
    await expect(row(page, last)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await address(page)).node).toBe(last);
  });
});

test("a refused address leaves the editor alone and catches up later", async ({ page }) => {
  await page.addInitScript(() => {
    const replace = window.history.replaceState.bind(window.history);
    window.history.replaceState = (...args) => {
      if (document.documentElement.dataset.refuse === "true")
        throw new DOMException("More than 100 times per 30 seconds", "SecurityError");
      replace(...args);
    };
  });
  await page.goto("/");
  await openFile(page, "Limits", [box("one"), box("two", 1)]);
  await row(page, "one").click();
  await expect.poll(async () => (await address(page)).node).toBe("one");
  await settle(page);
  await page.evaluate(() => {
    document.documentElement.dataset.refuse = "true";
  });
  await row(page, "two").click();
  await settle(page);
  await expect(row(page, "two")).toHaveAttribute("aria-pressed", "true");
  expect((await address(page)).node).toBe("one");
  await page.evaluate(() => {
    document.documentElement.dataset.refuse = "false";
  });
  await expect.poll(async () => (await address(page)).node, { timeout: 15_000 }).toBe("two");
});

test("a comment link opens its comment again after a reload, until a layer is selected", async ({
  page,
}) => {
  await page.goto("/");
  await openFile(page, "Notes", [box("n1"), box("n2", 3)]);
  await page.locator('[data-id="n1"]').click();
  await page.keyboard.press("c");
  await page.locator('[data-id="n1"]').click();
  const composer = page.getByTestId("comment-composer");
  await composer.getByLabel("New comment").fill("Look here");
  await composer.getByRole("button", { name: "Post", exact: true }).click();
  const card = page.getByTestId("comment-thread-popover");
  await expect(card).toBeVisible();
  const comment = await page.locator("[data-comment-pin]").getAttribute("data-comment-pin");

  if (comment === null) throw new Error("Expected a comment");
  await card.getByRole("button", { name: "Close thread" }).click();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await address(page)).node).toBe(undefined);

  const { file = "", page: pageId = "" } = await address(page);
  await paste(page, "#" + new URLSearchParams({ file, page: pageId, comment }).toString());
  await expect(card).toBeVisible();
  await settle(page);
  await page.reload();
  await expect(card).toBeVisible();
  expect((await address(page)).comment).toBe(comment);

  await card.getByRole("button", { name: "Close thread" }).click();
  await row(page, "n2").click();
  await page.reload();
  await expect(row(page, "n2")).toHaveAttribute("aria-pressed", "true");
  await expect(card).toHaveCount(0);
});

test("going back to the address of another file opens that file", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "First", [box("a1"), box("a2", 1)]);
  await row(page, "a1").click();
  await expect.poll(async () => (await address(page)).node).toBe("a1");
  const first = await address(page);
  await openFile(page, "Second", [box("b1")]);
  await expect.poll(async () => (await address(page)).file).not.toBe(first.file);
  await paste(page, "#" + new URLSearchParams(first).toString());
  await expect(row(page, "a1")).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(row(page, "b1")).toBeVisible();
  await row(page, "b1").click();
  await page.reload();
  await expect(row(page, "b1")).toHaveAttribute("aria-pressed", "true");
});

test.describe("shared files", () => {
  let server: CollabServer;
  let stop: () => Promise<void>;

  test.beforeEach(async () => {
    const { dbPath, remove } = await createE2eDb();
    server = await startCollabServer({ host: "127.0.0.1", port: 0, dbPath });
    stop = async () => {
      await server.close();
      await remove();
    };
  });

  test.afterEach(() => stop());

  const createRoom = (name: string, layers: readonly Layer[]) =>
    server.createRoom({ design: fromSheet({ version: 1, name, layers }) });

  type Room = Awaited<ReturnType<typeof createRoom>>;

  const link = (room: Room, more: Record<string, string> = {}) =>
    "#" +
    new URLSearchParams({
      room: room.roomId,
      token: Redacted.value(room.editorToken),
      server: server.wsUrl,
      ...more,
    }).toString();

  test("after leaving a room, a reload opens the file made from it, and the earlier file is kept", async ({
    page,
  }) => {
    const room = await createRoom("Room", [box("shared")]);
    await page.goto("/");
    await openFile(page, "My work", [box("mine")]);
    await expect(row(page, "mine")).toBeVisible();
    await settle(page);
    await page.goto("about:blank");
    await page.goto("/" + link(room));
    await synced(page);
    await page.getByTestId("share-button").click();
    await page.getByTestId("leave-room-button").click();
    await row(page, "shared").click();
    await settle(page);
    const left = await address(page);
    expect(left).toMatchObject({ node: "shared" });
    expect(left).not.toHaveProperty("room");

    const visits = [
      () => page.reload(),
      async () => {
        await page.goto("about:blank");
        await page.goto("/");
      },
    ];

    await inTurn(visits, async (visit) => {
      await visit();
      await expect(row(page, "shared")).toBeVisible();
      await expect(page.getByLabel("Document name")).toHaveValue("Room");
    });
    await openFromLibrary(page, "My work");
    await expect(row(page, "mine")).toBeVisible();
    await expect(row(page, "shared")).toHaveCount(0);
  });

  for (const kind of ["share", "layer"] as const)
    test(
      "a pasted " + kind + " link to another room stays until a reload opens it",
      async ({ page }) => {
        const first = await createRoom("First", [box("a1"), box("a2", 1)]);
        const second = await createRoom("Second", [box("b1"), box("b2", 1)]);
        const { activePageId } = fromSheet({ version: 1, name: "", layers: [] });
        await page.goto("/" + link(first));
        await synced(page);
        await row(page, "a1").click();
        await settle(page);
        await paste(page, link(second, kind === "share" ? {} : { page: activePageId, node: "b2" }));
        await expect(status(page)).toContainText("Reload the page to open it");
        await row(page, "a2").click();
        await settle(page);
        expect(await address(page)).toMatchObject({
          room: second.roomId,
          token: Redacted.value(second.editorToken),
        });
        await page.reload();
        await synced(page);
        await expect(row(page, "b2")).toHaveAttribute(
          "aria-pressed",
          kind === "layer" ? "true" : "false",
        );
        await row(page, "b1").click();
        await expect.poll(async () => (await address(page)).node).toBe("b1");
      },
    );

  test("a share link pasted over a file goes when another file opens", async ({ page }) => {
    const room = await createRoom("Room", [box("shared")]);
    await page.goto("/");
    await openFile(page, "First", [box("f1")]);
    await settle(page);
    await paste(page, link(room));
    await expect(status(page)).toContainText("Reload the page to open it");
    await openFile(page, "Second", [box("s1")]);
    await expect(row(page, "s1")).toBeVisible();
    await expect.poll(async () => (await address(page)).file).not.toBe(undefined);
    expect(await address(page)).not.toHaveProperty("token");
  });

  test("a room joined in an open tab leaves the address, and its link pasted later stays", async ({
    page,
  }) => {
    const room = await createRoom("Room", [box("shared"), box("other", 1)]);
    await page.goto("/");
    await openFile(page, "Mine", [box("mine")]);
    await settle(page);
    await page.getByTestId("share-button").click();
    await page.getByText("Open shared link", { exact: true }).first().click();
    await page
      .locator(".share-dialog input:visible")
      .first()
      .fill(page.url().split("#")[0] + link(room));
    await page.keyboard.press("Enter");
    await synced(page);
    await page.keyboard.press("Escape");
    await row(page, "shared").click();
    await expect.poll(async () => (await address(page)).node).toBe("shared");
    const joined = await page.evaluate(() => window.location.hash);
    await page.getByTestId("share-button").click();
    await page.getByTestId("leave-room-button").click();
    await row(page, "other").click();
    await settle(page);
    expect(await address(page)).not.toHaveProperty("room");

    await paste(page, joined);
    await settle(page);
    await row(page, "other").click();
    await page.keyboard.press("Delete");
    await expect(row(page, "other")).toHaveCount(0);
    await settle(page);
    expect(await address(page)).toMatchObject({ room: room.roomId });
  });

  test("coming back to a deleted layer says nothing and does not move the view", async ({
    page,
    context,
  }) => {
    let online = true;
    await page.routeWebSocket(/\/ws\?/, (socket) => {
      if (online) socket.connectToServer();
      else void socket.close();
    });
    const room = await createRoom("Room", [box("a1"), box("a2", 1)]);
    await page.goto("/" + link(room));
    await synced(page);
    await row(page, "a2").click();
    await settle(page);
    await page.goto("about:blank");

    // Another tab deletes the layer, also from the copy of the room in this browser.
    const other = await context.newPage();
    await other.goto("/" + link(room));
    await synced(other);
    await row(other, "a2").click();
    await other.keyboard.press("Delete");
    await expect(row(other, "a2")).toHaveCount(0);
    await settle(other);
    await other.close();

    // Only the server can tell that the layer is gone, so the address waits for the connection.
    online = false;
    await page.goBack();
    await expect(row(page, "a1")).toBeVisible();
    await expect(row(page, "a2")).toHaveCount(0);
    await page.mouse.move(800, 500);
    await page.mouse.wheel(0, 180);
    await settle(page);
    const camera = () => page.locator(".camera").evaluate((element) => element.style.cssText);
    const moved = await camera();
    online = true;
    await expect(page.locator('[data-collab-status="synced"]')).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await expect(status(page)).not.toContainText("could not be found");
    expect(await camera()).toBe(moved);
    expect((await address(page)).node).toBe(undefined);
  });

  test("a room link pasted over a local file waits for the reload", async ({ page }) => {
    const room = await createRoom("Room", [box("shared")]);
    await page.goto("/");
    await openFile(page, "Local", [box("l1"), box("l2", 1)]);
    await row(page, "l1").click();
    await settle(page);
    await paste(page, link(room));
    await row(page, "l2").click();
    await settle(page);
    expect((await address(page)).room).toBe(room.roomId);

    // Another local file is a real switch, so the address follows the open file again.
    await openFile(page, "Other", [box("o1")]);
    await expect.poll(async () => (await address(page)).file).toBeTruthy();
    await paste(page, link(room));
    await settle(page);
    await page.reload();
    await synced(page);
    await expect(row(page, "shared")).toBeVisible();
  });

  test("a token never goes to another server that has the same room", async ({ page }) => {
    const room = await createRoom("Room", [box("a1"), box("a2", 1)]);
    await page.goto("/" + link(room));
    await synced(page);
    await row(page, "a1").click();
    await expect.poll(async () => (await address(page)).node).toBe("a1");
    const { page: openPage = "" } = await address(page);
    await paste(
      page,
      link(room, {
        token: "secret-of-the-other-server",
        server: "wss://other.example.test/ws",
        page: openPage,
        node: "a2",
      }),
    );
    await expect(status(page)).toContainText("Reload the page to open it");
    await row(page, "a2").click();
    await settle(page);
    expect(await address(page)).toMatchObject({
      token: "secret-of-the-other-server",
      server: "wss://other.example.test/ws",
    });
  });

  test("a viewer comes back to the page and layer they looked at", async ({ page }) => {
    const room = await createRoom("Room", [box("a1"), box("a2", 1)]);
    const viewerToken = Redacted.value(room.viewerToken);
    await page.goto("/" + link(room, { token: viewerToken }));
    await synced(page);
    await row(page, "a2").click();
    await expect.poll(async () => (await address(page)).node).toBe("a2");
    await page.reload();
    await synced(page);
    await expect(row(page, "a2")).toHaveAttribute("aria-pressed", "true");
    expect((await address(page)).token).toBe(viewerToken);
  });

  test("after a revoked link, the address keeps the new link and never the old token", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined || server.adminToken === null) throw new Error("Expected a server");

    const request = (path: string, method: string, token: string, body: string) =>
      fetch(server.url + path, {
        method,
        headers: {
          Origin: baseURL,
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body,
      });

    const created = decodeCreatedRoom(
      await (
        await request(
          "/api/rooms",
          "POST",
          Redacted.value(server.adminToken),
          JSON.stringify({
            design: fromSheet({ version: 1, name: "Team", layers: [box("a1"), box("a2", 1)] }),
            teamName: "Team",
            ownerName: "Ada",
            ownerEmail: "ada@example.test",
            linkAccess: "anyone",
          }),
        )
      ).json(),
    );

    const shared = (token: string) =>
      "#" + new URLSearchParams({ room: created.roomId, token, server: server.wsUrl }).toString();

    await page.goto("/" + shared(created.shareLink.token));
    await synced(page);
    await row(page, "a1").click();
    await expect.poll(async () => (await address(page)).node).toBe("a1");

    const newShareToken = decodeSharing(
      await (
        await request(
          "/api/rooms/" + created.roomId + "/sharing",
          "PATCH",
          created.sessionToken,
          JSON.stringify({ rotateShareLink: true }),
        )
      ).json(),
    ).shareLink.token;

    await expect(page.getByTestId("collab-access-error")).toBeVisible();
    await row(page, "a2").click();
    await settle(page);
    expect((await address(page)).token).toBe(created.shareLink.token);
    await paste(page, shared(newShareToken));
    await row(page, "a1").click();
    await settle(page);
    expect((await address(page)).token).toBe(newShareToken);
    await page.reload();
    await synced(page);
    await expect(row(page, "a1")).toBeVisible();
    expect((await address(page)).token).toBe(newShareToken);
  });
});
