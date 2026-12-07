// Library (snapshots, Changes, setlists), Live with a setlist and its Notes view, and the Master panel's
// Global EQ. Demo pedal in the browser. The Save/Export file dialogs are desktop-only and not exercised here.
import { expect, test, type Page } from "@playwright/test";
import { openDemo, tiles } from "./helpers";

test.beforeEach(async ({ page }) => { await openDemo(page); });

const unlock = async (page: Page) => {
  const t = page.getByTestId("edit-toggle");
  if ((await t.getAttribute("aria-pressed")) !== "true") await t.click();
};
const openLibrary = async (page: Page, tab: "library" | "changes" | "setlists") => {
  await page.getByTestId("open-library").click();
  await expect(page.getByTestId("library-sheet")).toBeVisible();
  await page.getByTestId(`ls-tab-${tab}`).click();
};

test.describe("Library", () => {
  test("keep the current sound, note it, compare, delete it, and close with Escape", async ({ page }) => {
    await openLibrary(page, "library");
    await expect(page.getByTestId("ls-empty")).toBeVisible();
    await page.getByTestId("ls-keep").click();
    const item = page.getByTestId("ls-item");
    await expect(item).toHaveCount(1);
    await page.getByTestId("ls-note").fill("my clean tone");
    await page.getByTestId("ls-note").press("Tab");
    await page.getByTestId("ls-compare").click();
    await expect(page.getByTestId("ls-compare")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("ls-delete").click();
    await page.getByTestId("ls-delete-yes").click();
    await expect(item).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("library-sheet")).toBeHidden();
  });

  test("a snapshot can be applied after an edit, and Changes lists what differs from the saved preset", async ({ page }) => {
    await unlock(page);
    await openLibrary(page, "library");
    await page.getByTestId("ls-keep").click();
    await page.getByTestId("library-scrim").click({ position: { x: 2, y: 2 } });
    await tiles(page).first().focus();
    await page.keyboard.press("b"); // an unsaved edit
    await expect(page.getByTestId("edited")).toBeVisible();
    await openLibrary(page, "changes");
    await expect(page.getByTestId("ls-changes-title")).toBeVisible();
    await page.getByTestId("ls-tab-library").click();
    await page.getByTestId("ls-apply").click();
    await expect(page.getByTestId("library-sheet")).toBeVisible();
  });
});

test.describe("setlists and Live", () => {
  test("build a setlist, use it in Live, step songs, read the note full screen", async ({ page }) => {
    await openLibrary(page, "setlists");
    await page.getByTestId("sl-new-name").fill("Friday gig");
    await page.getByTestId("sl-create").click();
    await expect(page.getByTestId("sl-name")).toHaveValue("Friday gig");
    const pick = page.getByTestId("sl-pick");
    for (const idx of [1, 2]) {
      await pick.selectOption({ index: idx });
      await page.getByTestId("sl-add").click();
    }
    await expect(page.getByTestId("sl-item")).toHaveCount(2);
    await page.getByTestId("sl-song").first().fill("Opener");
    await page.getByTestId("sl-song").first().press("Tab");
    await page.getByTestId("sl-note").first().fill("capo 2\nlong intro");
    await page.getByTestId("sl-note").first().press("Tab");
    await page.getByTestId("sl-active").check();
    await page.keyboard.press("Escape");

    await page.getByTestId("live").click();
    await expect(page.getByTestId("live-view")).toBeVisible();
    await expect(page.getByTestId("live-setlist")).toBeVisible();
    await expect(page.getByTestId("live-sl-pos")).toContainText("of 2");
    await page.getByTestId("live-sl-next").click();
    await expect(page.getByTestId("live-sl-pos")).toContainText("Song 2 of 2");
    await page.getByTestId("live-sl-prev").click();
    await expect(page.getByTestId("live-sl-title")).toHaveText("Opener");
    await expect(page.getByTestId("live-sl-note")).toContainText("capo 2");

    await page.getByTestId("live-notes-toggle").click();
    const text = page.getByTestId("live-notes-text");
    await expect(text).toContainText("long intro");
    const size = async () => parseFloat(await text.evaluate((el) => getComputedStyle(el).fontSize));
    const s0 = await size();
    await page.getByTestId("live-notes-larger").click();
    expect(await size()).toBeGreaterThan(s0);
    await page.getByTestId("live-notes-smaller").click();
    expect(await size()).toBe(s0);
    await page.getByTestId("live-notes-toggle").click(); // back to the controls
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("live-view")).toBeHidden();
  });

  test("Live can switch the setlist off and the big arrows step presets again", async ({ page }) => {
    await openLibrary(page, "setlists");
    await page.getByTestId("sl-new-name").fill("Two");
    await page.getByTestId("sl-create").click();
    await page.getByTestId("sl-pick").selectOption({ index: 1 });
    await page.getByTestId("sl-add").click();
    await page.getByTestId("sl-active").check();
    await page.keyboard.press("Escape");
    await page.getByTestId("live").click();
    await expect(page.getByTestId("live-setlist")).toBeVisible();
    await page.getByTestId("live-sl-pick").selectOption("");
    await expect(page.getByTestId("live-setlist")).toBeHidden();
    const before = await page.getByTestId("live-preset").textContent();
    await page.getByTestId("live-next").click();
    await expect(page.getByTestId("live-preset")).not.toHaveText(before!);
  });
});

test.describe("Master and Global EQ", () => {
  test("the OUT pill opens Master with the Global EQ; handles move with the keyboard and Flatten resets", async ({ page }) => {
    await unlock(page);
    await page.getByTestId("pill-out").click();
    const eq = page.getByTestId("global-eq");
    await expect(eq).toBeVisible();
    const handles = page.getByTestId("geq-handle");
    await expect(handles).toHaveCount(4);
    const h = handles.first();
    await h.focus();
    const before = Number(await h.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowUp");
    await expect(h).toHaveAttribute("aria-valuenow", String(before + 0.5));
    await page.getByTestId("geq-flatten").click();
    await expect(h).toHaveAttribute("aria-valuenow", "0");
  });

  test("dragging a handle with the mouse changes its frequency", async ({ page }) => {
    await unlock(page);
    await page.getByTestId("pill-out").click();
    const h = page.getByTestId("geq-handle").first();
    const val = () => h.getAttribute("aria-valuetext");
    const before = await val();
    await h.scrollIntoViewIfNeeded();
    const b = (await h.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 120, b.y + b.height / 2 - 20, { steps: 8 });
    await page.mouse.up();
    expect(await val()).not.toBe(before);
  });

  test("right-click on a band opens its menu: Reset gain returns it to 0 dB and Escape closes the menu", async ({ page }) => {
    await unlock(page);
    await page.getByTestId("pill-out").click();
    const h = page.getByTestId("geq-handle").first();
    await h.scrollIntoViewIfNeeded();
    await h.focus();
    await page.keyboard.press("ArrowUp");
    await expect(h).not.toHaveAttribute("aria-valuenow", "0");
    await h.click({ button: "right" });
    await expect(page.getByTestId("eq-band-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("eq-band-menu")).toBeHidden();
    await h.click({ button: "right" });
    await page.getByTestId("eqmenu-gain").click();
    await expect(h).toHaveAttribute("aria-valuenow", "0");
    await expect(page.getByTestId("eq-band-menu")).toBeHidden();
  });

  test("band tabs switch the controls; nothing moves while editing is locked", async ({ page }) => {
    await page.getByTestId("pill-out").click();
    await page.getByTestId("geq-band").nth(2).click();
    await expect(page.getByTestId("geq-band").nth(2)).toHaveAttribute("aria-selected", "true");
    const h = page.getByTestId("geq-handle").nth(1);
    const before = await h.getAttribute("aria-valuenow");
    if ((await page.getByTestId("edit-toggle").getAttribute("aria-pressed")) === "true") await page.getByTestId("edit-toggle").click();
    await h.focus();
    await page.keyboard.press("ArrowUp");
    await expect(h).toHaveAttribute("aria-valuenow", before!);
  });
});
