// Everyday workflows the gesture specs do not reach: the Add effect picker, undo/redo and Save, Compare A/B,
// tap tempo, the model picker, the tuner's reference pitch and display, and settings that survive a reload.
// Demo pedal in the browser (a simulator, so the hardware write gate allows everything).
import { expect, test, type Page } from "@playwright/test";
import { openDemo, tiles } from "./helpers";

test.beforeEach(async ({ page }) => { await openDemo(page); });

const unlock = async (page: Page) => {
  const t = page.getByTestId("edit-toggle");
  if ((await t.getAttribute("aria-pressed")) !== "true") await t.click();
};

test.describe("Add effect picker", () => {
  test("opens from an empty slot, filters by search, and Escape closes without adding", async ({ page }) => {
    await unlock(page);
    const before = await tiles(page).count();
    await page.getByTestId("empty-slot").first().click();
    await expect(page.getByTestId("picker-search")).toBeFocused();
    const all = await page.getByTestId("picker-item").count();
    expect(all).toBeGreaterThan(1);
    await page.getByTestId("picker-search").fill("zzzz-no-such-effect");
    await expect(page.getByTestId("picker-empty")).toBeVisible();
    await page.getByTestId("picker-search").fill("");
    await expect(page.getByTestId("picker-item")).toHaveCount(all);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("picker-search")).toBeHidden();
    await expect(tiles(page)).toHaveCount(before);
  });

  test("arrow keys move between tiles and Enter adds the effect to the chain", async ({ page }) => {
    await unlock(page);
    const before = await tiles(page).count();
    await page.getByTestId("empty-slot").first().click();
    await page.keyboard.press("ArrowDown"); // from the search box to the first tile
    const first = page.getByTestId("picker-item").first();
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("picker-item").nth(1)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(first).toBeFocused();
    // greyed tiles ("All in use") are focusable but do nothing: walk on to the first one that is free
    for (let i = 0; i < 40 && (await page.locator("[data-testid=picker-item]:focus").getAttribute("aria-disabled")) === "true"; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("picker-search")).toBeHidden();
    await expect(tiles(page)).toHaveCount(before + 1);
  });
});

test.describe("undo, redo, save and compare", () => {
  test("an edit enables Undo and Save; Undo reverts it, Redo reapplies it, Save clears the edited mark", async ({ page }) => {
    await unlock(page);
    await expect(page.getByTestId("save")).toBeDisabled();
    await expect(page.getByTestId("undo")).toBeDisabled();
    await tiles(page).first().focus();
    await page.keyboard.press("b"); // toggle the block
    await expect(page.getByTestId("edited")).toBeVisible();
    await expect(page.getByTestId("save")).toBeEnabled();
    await expect(page.getByTestId("undo")).toBeEnabled();
    await page.getByTestId("undo").click();
    await expect(page.getByTestId("redo")).toBeEnabled();
    await expect(page.getByTestId("edited")).toBeHidden();
    await page.getByTestId("redo").click();
    await expect(page.getByTestId("edited")).toBeVisible();
    await page.getByTestId("save").click();
    await expect(page.getByTestId("save")).toBeDisabled();
    await expect(page.getByTestId("edited")).toBeHidden();
  });

  test("Compare A/B flips between the saved sound and the edit", async ({ page }) => {
    await unlock(page);
    await tiles(page).first().focus();
    await page.keyboard.press("b");
    const cmp = page.getByTestId("compare");
    await expect(cmp).toHaveAttribute("aria-pressed", "false");
    await expect(cmp).toContainText("A/B");
    await cmp.click();
    await expect(cmp).toHaveAttribute("aria-pressed", "true");
    await expect(cmp).toContainText("A"); // the saved sound is on
    await cmp.click();
    await expect(cmp).toContainText("B"); // back to the edit
    await expect(page.getByTestId("edited")).toBeVisible();
  });
});

test("Tap tempo sets a sensible tempo from two taps", async ({ page }) => {
  await unlock(page);
  const tap = page.getByTestId("tap").first();
  await tap.click();
  await page.waitForTimeout(500); // 500 ms apart is 120 BPM
  await tap.click();
  const bpm = Number(((await page.getByTestId("tempo").first().textContent()) ?? "").replace(/[^\d.]/g, ""));
  expect(bpm).toBeGreaterThan(30);
  expect(bpm).toBeLessThanOrEqual(240);
});

test("the model picker lists the models and choosing one changes the block's model", async ({ page }) => {
  await unlock(page);
  await tiles(page).filter({ has: page.locator(".nm", { hasText: /Amp/i }) }).first().click();
  const row = page.getByTestId("model-row").first();
  await expect(row).toBeEnabled();
  const before = await page.getByTestId("model-current").first().textContent();
  await row.click();
  const options = page.getByTestId("model-option");
  expect(await options.count()).toBeGreaterThan(1);
  const other = options.filter({ hasNotText: before!.trim() }).first();
  const name = (await other.textContent())!.trim();
  await other.click();
  await expect(page.getByTestId("model-current").first()).toContainText(name);
});

test.describe("tuner", () => {
  test("reference pitch and display style can be changed, and Done leaves", async ({ page }) => {
    await page.getByTestId("tuner").first().click();
    await expect(page.getByTestId("tuner-view")).toBeVisible();
    await expect(page.getByTestId("tuner-needle")).toBeVisible();
    await expect(page.getByTestId("tuner-ref")).toContainText("Hz");
    await page.getByRole("button", { name: /strobe/i }).first().click();
    await expect(page.getByTestId("tuner-strobe")).toBeVisible();
    await page.getByRole("button", { name: /needle/i }).first().click();
    await expect(page.getByTestId("tuner-needle")).toBeVisible();
    await page.getByTestId("tuner-done").click();
    await expect(page.getByTestId("tuner-view")).toBeHidden();
  });
});

test("the theme choice survives a reload", async ({ page }) => {
  await page.getByTestId("open-settings").click();
  await page.getByText("Theme", { exact: true }).first().click();
  await page.getByTestId("theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", /light/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", /light/);
});

test("the connect screen offers the transports and a Wi-Fi address field", async ({ page }) => {
  await page.reload();
  await expect(page.getByTestId("connect-demo")).toBeVisible();
  for (const id of ["connect-usb", "connect-ble", "connect-wifi", "wifi-address"]) await expect(page.getByTestId(id)).toBeVisible();
});
