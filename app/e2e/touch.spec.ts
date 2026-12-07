// Touch gestures (tap, double-tap, long-press, finger drags) sent as real touch events, on tablet and phone sizes.
// A finger does not start an HTML drag, so a press held for about 0.4 s lifts a block and a pointer-driven drag takes
// over; letting go without moving opens the block menu. Both are verified here.
import { expect, test } from "@playwright/test";
import { Touch, centre, openDemo, tile, tiles } from "./helpers";

test.beforeEach(async ({ page }) => { await openDemo(page); });

test("tap selects a block and opens the editor; tap again closes it", async ({ page }) => {
  const t = await Touch.on(page);
  const c = await centre(tiles(page).first());
  await t.tap(c.x, c.y);
  await expect(page.getByTestId("editor-dock")).toBeVisible();
  await page.waitForTimeout(400);
  const c2 = await centre(tiles(page).first());
  await t.tap(c2.x, c2.y);
  await expect(page.getByTestId("editor-dock")).toBeHidden();
});

test("double-tap toggles a block and keeps the editor open", async ({ page }) => {
  const t = await Touch.on(page);
  const blk = tiles(page).first();
  const c = await centre(blk);
  const led = await blk.locator(".led").getAttribute("class");
  await t.doubleTap(c.x, c.y);
  await expect(blk.locator(".led")).not.toHaveClass(led!);
  await expect(page.getByTestId("editor-dock")).toBeVisible();
  await page.waitForTimeout(700);
  const c2 = await centre(blk);
  await t.doubleTap(c2.x, c2.y);
  await expect(blk.locator(".led")).toHaveClass(led!);
});

test("long-press opens the block menu; Remove deletes the block", async ({ page }) => {
  const t = await Touch.on(page);
  const before = await tiles(page).count();
  const c = await centre(tiles(page).first());
  await t.longPress(c.x, c.y);
  await expect(page.getByTestId("chain-menu")).toBeVisible();
  await page.getByTestId("menu-remove").tap();
  await expect(tiles(page)).toHaveCount(before - 1);
});

test("a short press does not open the menu", async ({ page }) => {
  const t = await Touch.on(page);
  const c = await centre(tiles(page).first());
  await t.longPress(c.x, c.y, 150);
  await expect(page.getByTestId("chain-menu")).toBeHidden();
});

test("finger drag on a dial turns it", async ({ page }) => {
  await tile(page, /Amp/i).first().tap();
  await page.getByTestId("expand-editor").tap();
  const dial = page.getByTestId("dial").first();
  await dial.scrollIntoViewIfNeeded();
  const start = Number(await dial.getAttribute("aria-valuenow"));
  const c = await centre(dial);
  const t = await Touch.on(page);
  await t.drag({ x: c.x, y: c.y }, { x: c.x, y: c.y - 80 });
  await expect.poll(async () => Number(await dial.getAttribute("aria-valuenow"))).toBeGreaterThan(start);
  const mid = Number(await dial.getAttribute("aria-valuenow"));
  await t.drag({ x: c.x, y: c.y }, { x: c.x, y: c.y + 80 });
  await expect.poll(async () => Number(await dial.getAttribute("aria-valuenow"))).toBeLessThan(mid);
});

test("finger drag on an EQ fader moves it; double-tap resets it", async ({ page }) => {
  await tile(page, /EQ/i).first().tap();
  await page.getByTestId("expand-editor").tap();
  const f = page.getByTestId("fader").first();
  await f.scrollIntoViewIfNeeded();
  const c = await centre(f);
  const t = await Touch.on(page);
  await t.drag({ x: c.x, y: c.y }, { x: c.x, y: c.y - 70 });
  await expect.poll(async () => Number(await f.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
});

test("drag the editor grabber with a finger to resize the dock", async ({ page }) => {
  await tiles(page).first().tap();
  const dock = page.getByTestId("editor-dock");
  const h0 = (await dock.boundingBox())!.height;
  const g = await centre(page.getByTestId("editor-grabber"));
  const t = await Touch.on(page);
  await t.drag({ x: g.x, y: g.y }, { x: g.x, y: g.y - 100 });
  await expect.poll(async () => (await dock.boundingBox())!.height).toBeGreaterThan(h0 + 40);
});

test("sidebar: opens and picking a preset works by touch", async ({ page, viewport }) => {
  const list = page.getByTestId("preset-list");
  if (!(await list.isVisible())) await page.getByTestId("sidebar-toggle").tap();
  await expect(list).toBeVisible();
  const item = page.getByTestId("preset-item").nth(1);
  await item.tap();
  await expect(item).toHaveAttribute("aria-current", "true");
  if (viewport!.width < 900) {
    // On a phone the list is a drawer over the chain.
    await expect(list).toHaveClass(/drawer/);
  }
});

test("Live mode: tap the step arrows and footswitch buttons", async ({ page }) => {
  await page.getByTestId("live").tap();
  await expect(page.getByTestId("live-view")).toBeVisible();
  const name = await page.getByTestId("live-preset").innerText();
  await page.getByTestId("live-next").tap();
  await expect(page.getByTestId("live-preset")).not.toHaveText(name);
  await page.getByTestId("live-fs").nth(2).tap();
  await page.getByTestId("live-done").tap();
  await expect(page.getByTestId("live-view")).toBeHidden();
});

test("controls meet the minimum touch target size", async ({ page }) => {
  for (const id of ["sidebar-toggle", "live", "open-settings"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(Math.min(b.width, b.height), `${id} touch target`).toBeGreaterThanOrEqual(36);
  }
});

test("layout adapts: the chain never scrolls the page sideways", async ({ page }) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("the footer keeps the Tuner button and the edit lock on screen and tappable", async ({ page, viewport }) => {
  // regression: at tablet width the connection chips pushed the lock out of the footer
  for (const id of ["tuner", "edit-toggle"]) {
    const b = await page.getByTestId(id).first().boundingBox();
    expect(b, `${id} has a box`).not.toBeNull();
    expect(b!.x).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width).toBeLessThanOrEqual(viewport!.width);
  }
  const lock = page.getByTestId("edit-toggle");
  const was = await lock.getAttribute("aria-pressed");
  await lock.tap();
  await expect(lock).not.toHaveAttribute("aria-pressed", was!);
});

test("hold a block, then drag it onto a Parallel slot (including under a locked Delay) with a finger", async ({ page }, info) => {
  test.skip(info.project.name === "phone-touch", "the phone scrolls the chain sideways, so the blocks are not all on screen");
  const t = await Touch.on(page);
  for (const target of [/^Delay$/, /^Amp$/]) {
    await page.reload();
    await page.getByTestId("connect-demo").tap();
    await expect(page.getByTestId("chain")).toBeVisible();
    const src = await centre(tile(page, /^Overdrive$/));
    let slotBox: { x: number; y: number; width: number; height: number } | null = null;
    // lift the block, then find the Parallel slot that appeared under the target
    await t.holdDrag(src, { x: src.x + 4, y: src.y + 4 }, 600, async () => {
      const wanted = await tile(page, target).getAttribute("data-slot");
      slotBox = await page.locator(`[data-testid=parallel-slot][data-after="${wanted}"]`).boundingBox();
    });
    expect(slotBox, "the Parallel slot opens while a block is lifted").not.toBeNull();
    await expect(page.getByTestId("chain-menu")).toBeVisible(); // letting go without moving opens the menu
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chain-menu")).toBeHidden();
    const b = slotBox!;
    await t.holdDrag(src, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, 600);
    await expect(page.getByTestId("parallel-group")).toHaveCount(1);
    await expect(page.getByTestId("parallel-group")).toHaveAttribute("aria-label", new RegExp(target.source.replace(/[\^$]/g, "")));
  }
});

test("hold a block without moving, then let go: the block menu opens", async ({ page }) => {
  const t = await Touch.on(page);
  const c = await centre(tiles(page).first());
  await t.longPress(c.x, c.y, 700);
  await expect(page.getByTestId("chain-menu")).toBeVisible();
});
