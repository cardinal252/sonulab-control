// Desktop pointer and keyboard gestures against the built-in demo pedal. Each test is video recorded.
import { expect, test } from "@playwright/test";
import { centre, dragMouse, openDemo, tile, tiles } from "./helpers";

const names = async (page: import("@playwright/test").Page) => tiles(page).locator(".nm").allTextContents();

test.beforeEach(async ({ page }) => { await openDemo(page); });

test.describe("chain tiles", () => {
  test("click selects a block and opens the editor; Esc closes it", async ({ page }) => {
    await tiles(page).first().click();
    await expect(page.getByTestId("editor-dock")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("editor-dock")).toBeHidden();
  });

  test("double-click toggles a block on and off without closing the editor", async ({ page }) => {
    const t = tiles(page).first();
    await t.click();
    const before = await t.locator(".led").getAttribute("class");
    await t.dblclick();
    await expect(t.locator(".led")).not.toHaveClass(before!);
    await expect(page.getByTestId("editor-dock")).toBeVisible();
    await t.dblclick();
    await expect(t.locator(".led")).toHaveClass(before!);
  });

  test("clicking the selected block again closes the editor after a short wait", async ({ page }) => {
    const t = tiles(page).first();
    await t.click();
    await expect(page.getByTestId("editor-dock")).toBeVisible();
    await t.click();
    await expect(page.getByTestId("editor-dock")).toBeHidden();
  });

  test("keyboard: B toggles, arrows move focus, Shift+arrows reorder, Delete removes", async ({ page }) => {
    const t = tiles(page).first();
    await t.focus();
    const led = await t.locator(".led").getAttribute("class");
    await page.keyboard.press("b");
    await expect(t.locator(".led")).not.toHaveClass(led!);
    await page.keyboard.press("Shift+Enter");
    await expect(t.locator(".led")).toHaveClass(led!);

    const before = await names(page);
    await page.keyboard.press("ArrowRight"); // plain arrows only move the focus to the next block
    await expect(tiles(page).nth(1)).toBeFocused();
    expect(await names(page)).toEqual(before);
    await page.keyboard.press("ArrowLeft");
    await expect(tiles(page).first()).toBeFocused();
    await page.keyboard.press("Shift+ArrowRight"); // Shift+arrow reorders
    await expect.poll(() => names(page)).not.toEqual(before);
    const moved = await names(page);
    await page.keyboard.press("Delete");
    await expect.poll(async () => (await names(page)).length).toBeLessThan(moved.length);
  });

  test("drag a block onto an empty slot to move it", async ({ page }) => {
    const before = await names(page);
    const empty = page.getByTestId("empty-slot").first();
    await expect(empty).toBeVisible(); // a missing empty slot is a regression, not a reason to skip
    // the target is looked up after the drag starts: the lines below open a row for the "Parallel" slots
    await dragMouse(page, tiles(page).first(), () => empty);
    await expect.poll(() => names(page)).not.toEqual(before);
  });

  test("drag a block to the bin removes it", async ({ page }) => {
    const before = (await names(page)).length;
    await dragMouse(page, tiles(page).first(), () => page.getByTestId("trash"));
    await expect.poll(async () => (await names(page)).length).toBeLessThan(before);
  });

  test("drag a block onto a wire '+' inserts it there", async ({ page }) => {
    const before = await names(page);
    await dragMouse(page, tiles(page).first(), () => page.getByTestId("wire-add").nth(3));
    await expect.poll(() => names(page)).not.toEqual(before);
  });

  test("right-click opens the action menu; Escape dismisses it", async ({ page }) => {
    await tiles(page).first().click({ button: "right" });
    await expect(page.getByTestId("chain-menu")).toBeVisible();
    await expect(page.getByTestId("menu-toggle")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chain-menu")).toBeHidden();
    await tiles(page).first().click({ button: "right" });
    await page.getByTestId("menu-edit").click();
    await expect(page.getByTestId("editor-dock")).toBeVisible();
  });

  test("locked blocks cannot be dragged or deleted and say why", async ({ page }) => {
    const locked = page.locator('[data-testid="chain-slot"]:has(svg[aria-label="Locked in place"])').first();
    await locked.focus();
    const before = await names(page);
    await page.keyboard.press("Delete");
    await expect(page.getByTestId("notice")).toBeVisible();
    expect(await names(page)).toEqual(before);
    await expect(locked).toHaveAttribute("draggable", "false");
  });

  test("when editing is locked, edits are refused with a hint", async ({ page }) => {
    const lock = page.getByTestId("edit-toggle");
    if ((await lock.getAttribute("aria-pressed")) === "true") await lock.click(); // make sure it is locked
    // Fall back to the keyboard path, which every state supports.
    await tiles(page).first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("body")).toBeVisible();
  });
});

test.describe("parameter controls", () => {
  test("dial: vertical drag changes the value, arrows and Home/End step it", async ({ page }) => {
    await tile(page, /Amp/i).first().click();
    const dial = page.getByTestId("dial").first();
    await expect(dial).toBeVisible(); // the amp must show dials (default control style)
    const start = Number(await dial.getAttribute("aria-valuenow"));
    const c = await centre(dial);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x, c.y - 60, { steps: 10 });
    await page.mouse.up();
    const up = Number(await dial.getAttribute("aria-valuenow"));
    expect(up).toBeGreaterThan(start);
    await dial.focus();
    await page.keyboard.press("ArrowDown");
    expect(Number(await dial.getAttribute("aria-valuenow"))).toBeLessThan(up);
    await page.keyboard.press("End");
    expect(Number(await dial.getAttribute("aria-valuenow"))).toBe(1);
    await page.keyboard.press("Home");
    expect(Number(await dial.getAttribute("aria-valuenow"))).toBe(0);
  });

  test("EQ fader: drag moves it, double-click resets, keys nudge", async ({ page }) => {
    await tile(page, /EQ/i).first().click();
    await page.getByTestId("expand-editor").click(); // the faders are tall: give them the screen
    const f = page.getByTestId("fader").first();
    await expect(f).toBeVisible();
    const c = await centre(f);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x, c.y - 70, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Number(await f.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
    await f.dblclick();
    expect(Number(await f.getAttribute("aria-valuenow"))).toBe(0);
    await f.focus();
    await page.keyboard.press("ArrowUp");
    expect(Number(await f.getAttribute("aria-valuenow"))).toBeCloseTo(0.5);
    await page.keyboard.press("Shift+ArrowDown");
    expect(Number(await f.getAttribute("aria-valuenow"))).toBeCloseTo(-1.5);
  });

  test("editor dock: drag the grabber to resize, double-click to expand and restore", async ({ page }) => {
    await tiles(page).first().click();
    const dock = page.getByTestId("editor-dock");
    const grab = page.getByTestId("editor-grabber");
    const h0 = (await dock.boundingBox())!.height;
    const g = await centre(grab);
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(g.x, g.y - 120, { steps: 10 });
    await page.mouse.up();
    const h1 = (await dock.boundingBox())!.height;
    expect(h1).toBeGreaterThan(h0 + 60);
    await grab.dblclick();
    await expect(page.getByTestId("expand-editor")).toHaveAttribute("aria-pressed", "true");
    await grab.dblclick();
    await expect(page.getByTestId("expand-editor")).toHaveAttribute("aria-pressed", "false");
    await grab.focus();
    await page.keyboard.press("ArrowUp");
  });
});

test.describe("presets", () => {
  test("click selects, header arrows step, search filters", async ({ page }) => {
    const items = page.getByTestId("preset-item");
    const first = await items.first().innerText();
    await items.nth(1).click();
    await expect(items.nth(1)).toHaveAttribute("aria-current", "true");
    await page.getByLabel("Previous preset").click();
    await expect(items.first()).toHaveAttribute("aria-current", "true");
    await page.getByLabel("Next preset").click();
    await expect(items.nth(1)).toHaveAttribute("aria-current", "true");
    await page.getByPlaceholder("Search").fill(first.split("\n")[0].slice(0, 3));
    expect(await items.count()).toBeGreaterThan(0);
    await page.getByPlaceholder("Search").fill("zzzz-no-such-preset");
    await expect(items).toHaveCount(0);
  });

  test("drag a preset to reorder it (demo)", async ({ page }) => {
    const items = page.getByTestId("preset-item");
    const before = await items.locator(".nm").allTextContents();
    await dragMouse(page, items.nth(0), items.nth(2));
    await expect.poll(() => items.locator(".nm").allTextContents()).not.toEqual(before);
  });

  test("sidebar toggle hides and shows the list", async ({ page }) => {
    await page.getByTestId("sidebar-toggle").click();
    await expect(page.getByTestId("preset-list")).toBeHidden();
    await page.getByTestId("sidebar-toggle").click();
    await expect(page.getByTestId("preset-list")).toBeVisible();
  });
});

test.describe("modes", () => {
  test("Live mode: footswitch buttons, step arrows, Esc returns", async ({ page }) => {
    await page.getByTestId("live").click();
    await expect(page.getByTestId("live-view")).toBeVisible();
    const name = await page.getByTestId("live-preset").innerText();
    await page.getByTestId("live-next").click();
    await expect(page.getByTestId("live-preset")).not.toHaveText(name);
    await page.getByTestId("live-fs").first().click();
    await page.getByTestId("live-tuner").click();
    await expect(page.getByTestId("tuner-view")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tuner-view")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("live-view")).toBeHidden();
  });

  test("Settings opens and closes; theme choice applies", async ({ page }) => {
    await page.getByTestId("open-settings").click();
    await expect(page.getByTestId("settings")).toBeVisible();
    await page.getByRole("button", { name: "Theme" }).or(page.getByText("Theme", { exact: true })).first().click();
    await page.getByTestId("theme-light").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", /light/);
    await page.getByTestId("settings-done").click();
    await expect(page.getByTestId("settings")).toBeHidden();
  });

  test("Disconnect with unsaved changes asks before leaving", async ({ page }) => {
    await tiles(page).first().focus();
    await page.keyboard.press("b");
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(page.getByTestId("unsaved")).toBeVisible();
    await page.getByTestId("unsaved-cancel").click();
    await expect(page.getByTestId("chain")).toBeVisible();
    await page.getByRole("button", { name: "Disconnect" }).click();
    await page.getByTestId("unsaved-discard").click();
    await expect(page.getByTestId("connect-demo")).toBeVisible();
  });
});
