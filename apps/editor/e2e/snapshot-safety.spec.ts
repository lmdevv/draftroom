import { expect, test, type Page } from "@playwright/test";
import {
  assignedShortcuts,
  clickPickerButton,
  copySnapshot,
  launchSnapshotBrowser,
  pickerBadge,
  readClipboard,
  snapshotToast,
  startSnapshot,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

test.describe.configure({ mode: "parallel" });

let site: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browser: SnapshotBrowser;

let page: Page;

test.beforeAll(async () => {
  site = await startSnapshotFixtureServer();
  browser = await launchSnapshotBrowser();
});

test.beforeEach(async () => {
  page = await browser.context.newPage();
});

test.afterEach(() => page.close());

test.afterAll(async () => {
  await browser.close();
  await site.close();
});

const own = "Text of the person";

async function fillClipboard() {
  const writer = await browser.context.newPage();
  await writer.goto(site.baseUrl + "/pages/table");
  await writer.bringToFront();
  await writer.evaluate((text) => navigator.clipboard.writeText(text), own);
  await writer.close();
}

const clipboard = () => readClipboard(browser, site.baseUrl + "/pages/table");

const typed = {
  person: "Typedname",
  address: "typed@private.test",
  card: "4111111111111111",
  shown: "typed-visible-password",
  secret: "typed-password",
  amount: "98765",
  note: "Typed note",
};

for (const part of ["#root", "Full page", "Visible area"])
  test(`nothing that a person types into a React form leaves the page: ${part}`, async ({
    baseURL,
  }) => {
    await page.route("**/react-form", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><title>Form</title><body><div id="app"></div><script type="module" src="/e2e/fixtures/react-form.ts"></script>',
      }),
    );
    await page.goto(baseURL + "/react-form");

    await Object.entries(typed).reduce(async (before, [id, text]) => {
      await before;
      await page.locator("#" + id).click();
      await page.keyboard.type(text);
    }, Promise.resolve());

    // This is why the default value says nothing about where a text comes from.
    expect(
      await page.locator("#person").evaluate((input: HTMLInputElement) => input.defaultValue),
    ).toBe(typed.person);

    const { text, note } = await copySnapshot(browser, page, part);
    expect(text).toContain("Your name");
    expect(note).toContain("Text in fields was not copied, but the copy can show how long it is.");

    for (const value of Object.values(typed)) expect(text).not.toContain(value);
  });

for (const part of ["#root", "Full page"])
  test(`secrets of a page stay on the page: ${part}`, async () => {
    await page.goto(site.baseUrl + "/pages/secrets?session=SECRET-query#id_token=SECRET-hash");
    await page.locator("#editable").click();
    await page.keyboard.type("SECRET-typed");
    const { text, note } = await copySnapshot(browser, page, part);
    expect(text).toContain("Text that anyone can see");
    expect(text).toContain("page=2");
    expect(text.match(/SECRET-\w+/g) ?? []).toEqual([]);

    for (const loss of [
      "Text in fields was not copied, but the copy can show how long it is.",
      "choices in forms",
      "pictures that were not loaded",
    ])
      expect(note).toContain(loss);
  });

test("a copy does not tell what a person chooses in a form", async () => {
  await page.goto(site.baseUrl + "/pages/form");
  const before = await copySnapshot(browser, page, "#root");
  await page.locator("input[type=checkbox]").uncheck();
  await page.locator("input[type=radio]").check();
  await page.locator("select").selectOption("South bed");
  await page.locator("input[type=range]").fill("12");
  await page.locator("input[type=color]").fill("#123456");
  await page.locator("input[type=color]").blur();
  const after = await copySnapshot(browser, page, "#root");
  expect(after.text).toBe(before.text);
  expect(after.note).toContain("choices in forms");
});

test("a page cannot start a copy, change it or read it", async () => {
  await fillClipboard();
  await page.goto(site.baseUrl + "/pages/picking");

  const record = await page.evaluateHandle(() => {
    const seen: string[] = [];
    document.addEventListener("copy", () => seen.push("copy"), true);

    new MutationObserver((records) => {
      for (const node of records.flatMap(({ addedNodes }) => Array.from(addedNodes))) {
        if (!(node instanceof HTMLElement) || !node.hasAttribute("data-draftroom-snapshot"))
          continue;
        seen.push(node.shadowRoot === null ? "closed" : "open");

        setTimeout(() => {
          const decoy = document.querySelector("#decoy");
          const place = { bubbles: true, clientX: 60, clientY: 400 };
          decoy?.dispatchEvent(new MouseEvent("mousemove", place));
          decoy?.dispatchEvent(new MouseEvent("click", place));
          node.dispatchEvent(new MouseEvent("click", place));
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
          seen.push("sent");
        }, 20);
      }
    }).observe(document.documentElement, { childList: true });

    // Point at something else in the last moment.
    window.addEventListener(
      "pointerdown",
      () => window.dispatchEvent(new MouseEvent("mousemove", { clientX: 60, clientY: 400 })),
      true,
    );

    return seen;
  });

  await startSnapshot(browser, page);
  const seen = () => record.jsonValue();
  await expect.poll(seen).toEqual(["closed", "sent"]);
  await page.waitForTimeout(300);
  expect(await snapshotToast(page)).toBe("");
  expect(await clipboard()).toBe(own);

  await page.bringToFront();
  await page.locator("#real").hover({ force: true });
  const box = await page.locator("#real").boundingBox();
  await page.mouse.click((box?.x ?? 0) + 20, (box?.y ?? 0) + 20);
  await expect.poll(() => snapshotToast(page)).toContain("div#real");
  const text = await clipboard();
  expect(text).toContain("Real part");
  expect(text).not.toContain("Decoy part");
  expect(await seen()).not.toContain("copy");
});

test("copies on a site without HTTPS without showing the text to the page", async () => {
  await fillClipboard();
  await page.goto(site.baseUrl.replace("127.0.0.1", "plain.test") + "/pages/picking");
  expect(await page.evaluate(() => isSecureContext)).toBe(false);

  await page.evaluate(() => {
    document.addEventListener(
      "copy",
      (event: ClipboardEvent) => {
        event.clipboardData?.setData("text/plain", "forged");
        event.preventDefault();
      },
      true,
    );
  });
  await startSnapshot(browser, page);
  await clickPickerButton(page, "Visible area");
  await expect.poll(() => snapshotToast(page)).toContain("Copied the visible area");
  expect(await clipboard()).toContain("Real part");
});

test("picks disabled buttons, frames, dialogs and forms with confusing names", async () => {
  await page.goto(site.baseUrl + "/pages/picking");

  const heard = await page.evaluateHandle(() => {
    const names: string[] = [];

    for (const name of [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
      "keydown",
      "keyup",
    ])
      document.addEventListener(name, () => names.push(name));

    return names;
  });

  const pick = async (selector: string, label: string) => {
    await page.evaluate(() => document.querySelector("[data-draftroom-snapshot]")?.remove());
    const box = await page.locator(selector).boundingBox();
    await startSnapshot(browser, page);
    await page.mouse.move((box?.x ?? 0) + 30, (box?.y ?? 0) + 30);
    expect(await pickerBadge(page)).toContain(label);
    await page.mouse.click((box?.x ?? 0) + 30, (box?.y ?? 0) + 30);
    await expect.poll(() => snapshotToast(page)).toContain("Copied " + label);

    return page.evaluate(() => navigator.clipboard.readText());
  };

  expect(await pick("#off", "button#off")).toContain("Sold out");
  expect(await pick("#frame", "button#inner")).toContain("Inside a frame");
  expect(await page.evaluate(() => "frameClicks" in window)).toBe(false);
  const { text } = await copySnapshot(browser, page, "#named");
  expect(text).toContain("Classic");
  expect(text).toContain("Label");
  expect(await heard.jsonValue()).toEqual([]);
  await page.evaluate(() => document.querySelector("dialog")?.showModal());
  expect(await pick("#modal", "div#modal")).toContain("Part of a dialog");
});

test("gets its shortcut from the browser and ends with Escape", async () => {
  const commands = await assignedShortcuts(browser);

  expect(commands).toMatchObject([{ name: "_execute_action", shortcut: "Alt+Shift+D" }]);
  await page.goto(site.baseUrl + "/pages/table");
  await startSnapshot(browser, page);
  await expect(page.locator("[data-draftroom-snapshot]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-draftroom-snapshot]")).toHaveCount(0);
});

test("a full page copy ignores how far the page is scrolled", async () => {
  await page.goto(site.baseUrl + "/pages/sticky");
  const top = await copySnapshot(browser, page, "Full page");
  await page.evaluate(() => scrollTo(0, 500));
  const scrolled = await copySnapshot(browser, page, "Full page");
  expect(scrolled.text).toBe(top.text);
});
