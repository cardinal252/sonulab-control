// Parallel routing flow against the built-in demo pedal (simulator only: the hardware gate refuses it).
// Model under test, from the manufacturer-side diagram we were given (second-hand, not yet heard on a pedal):
// a run of parallel links is ONE group of side-by-side lanes; a series link joins whole groups.
//   A || B || C - D - E || F   =>   [A B C] -> D -> [E F]
// Screenshots are saved to e2e-results/parallel-evidence/ (and attached to the HTML report).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { dragMouse, openDemo, tiles } from "./helpers";

const EVIDENCE = "e2e-results/parallel-evidence";
mkdirSync(EVIDENCE, { recursive: true });

test.beforeEach(async ({ page }) => { await openDemo(page); });

const names = (page: Page) => tiles(page).locator(".nm").allTextContents();
const groups = (page: Page) => page.getByTestId("parallel-group");
/** Block names inside each group, left to right. */
const groupNames = async (page: Page) => {
  const out: string[][] = [];
  for (const g of await groups(page).all()) {
    const slots = (await g.getAttribute("data-slots"))!.split(",");
    const row: string[] = [];
    for (const s of slots) row.push((await page.locator(`[data-testid=chain-slot][data-slot="${s}"] .nm`).textContent())!.trim());
    out.push(row);
  }
  return out;
};
async function shot(page: Page, name: string, testInfo: import("@playwright/test").TestInfo, midDrag = false) {
  if (!midDrag) await page.mouse.move(2, 2); // out of the way, so no hover state is captured
  await page.waitForTimeout(250);
  const path = `${EVIDENCE}/${testInfo.project.name}-${name}.png`;
  await page.getByTestId("chain").screenshot({ path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}
/** Right-click the block `n`th (0-based) among the occupied ones and choose a menu action. */
async function menu(page: Page, n: number, id: "menu-parallel" | "menu-series") {
  await tiles(page).nth(n).click({ button: "right" });
  await page.getByTestId(id).click();
}

test("a series chain has no parallel group and offers 'run in parallel'", async ({ page }, testInfo) => {
  await expect(groups(page)).toHaveCount(0);
  await expect(page.getByTestId("special-routing")).toHaveCount(0);
  await tiles(page).nth(1).click({ button: "right" });
  await expect(page.getByTestId("menu-parallel")).toBeVisible();
  await expect(page.getByTestId("menu-series")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await shot(page, "1-series-chain", testInfo);
});

test("two blocks in parallel become one group of two stacked lanes", async ({ page }, testInfo) => {
  const before = await names(page);
  await menu(page, 1, "menu-parallel");
  await expect(groups(page)).toHaveCount(1);
  expect(await groupNames(page)).toEqual([[before[1], before[2]]]);
  expect(await names(page)).toEqual(before); // routing only: nothing moved

  // the two blocks sit in one column, one above the other
  const a = (await tiles(page).nth(1).boundingBox())!, b = (await tiles(page).nth(2).boundingBox())!;
  expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  expect(b.y).toBeGreaterThan(a.y + a.height / 2);
  // the next block stays on the same level as the first lane (series after the group)
  const c = (await tiles(page).nth(3).boundingBox())!;
  expect(c.x).toBeGreaterThan(a.x + a.width);
  expect(Math.abs(c.y - a.y)).toBeLessThan(2);
  await shot(page, "2-pair", testInfo);

  // and back to series
  await menu(page, 1, "menu-series");
  await expect(groups(page)).toHaveCount(0);
  const a2 = (await tiles(page).nth(1).boundingBox())!, b2 = (await tiles(page).nth(2).boundingBox())!;
  expect(Math.abs(a2.y - b2.y)).toBeLessThan(2);
});

test("the chain from the diagram: [A B C] -> D -> [E F], built one link at a time", async ({ page }, testInfo) => {
  const before = await names(page);
  // A=1, B=2, C=3 are three consecutive blocks; D is the 4th; E and F the 5th and 6th.
  await menu(page, 1, "menu-parallel"); // A || B
  await menu(page, 2, "menu-parallel"); // B || C
  await expect(groups(page)).toHaveCount(1);
  expect(await groupNames(page)).toEqual([[before[1], before[2], before[3]]]);
  await menu(page, 5, "menu-parallel"); // E || F
  await expect(groups(page)).toHaveCount(2);
  expect(await groupNames(page)).toEqual([[before[1], before[2], before[3]], [before[5], before[6]]]);
  expect(await names(page)).toEqual(before);

  // three lanes: same column, increasing y; the block after the group (D) is on the first lane's level
  const lane = async (n: number) => (await tiles(page).nth(n).boundingBox())!;
  const [l1, l2, l3] = [await lane(1), await lane(2), await lane(3)];
  expect(Math.abs(l1.x - l2.x) + Math.abs(l2.x - l3.x)).toBeLessThan(4);
  expect(l2.y).toBeGreaterThan(l1.y + 20);
  expect(l3.y).toBeGreaterThan(l2.y + 20);
  const d = await lane(4);
  expect(Math.abs(d.y - l1.y)).toBeLessThan(2);
  expect(d.x).toBeGreaterThan(l1.x + l1.width);
  await shot(page, "3-diagram-chain", testInfo);

  // splitting the middle link leaves a pair and a single block
  await menu(page, 2, "menu-series");
  await expect(groups(page)).toHaveCount(2);
  expect(await groupNames(page)).toEqual([[before[1], before[2]], [before[5], before[6]]]);
  await shot(page, "4-after-split", testInfo);
});

test("moving a block out of a group leaves its neighbours in series", async ({ page }) => {
  const before = await names(page);
  await menu(page, 1, "menu-parallel");
  await expect(groups(page)).toHaveCount(1);
  await tiles(page).nth(1).focus();
  await page.keyboard.press("Delete"); // remove the group's first block
  await expect(groups(page)).toHaveCount(0);
  expect((await names(page)).length).toBe(before.length - 1);
});

test("drag a block onto another block: they swap places, routing untouched", async ({ page }, testInfo) => {
  const before = await names(page);
  await dragMouse(page, tiles(page).nth(1), tiles(page).nth(3));
  await expect.poll(() => names(page)).toEqual(before.map((n, i) => (i === 1 ? before[3] : i === 3 ? before[1] : n)));
  await expect(groups(page)).toHaveCount(0);
  await shot(page, "5-swap", testInfo);
});

test("while dragging, every block shows an open Parallel slot; the dragged block's own is missing", async ({ page }, testInfo) => {
  const slots = page.getByTestId("parallel-slot");
  await expect(slots).toHaveCount(0);
  const s = (await tiles(page).nth(2).boundingBox())!;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2 + 12, s.y + s.height / 2 + 12, { steps: 4 });
  await expect(slots.first()).toBeVisible();
  const count = await tiles(page).count();
  await expect(slots).toHaveCount(count - 1);
  await shot(page, "6-open-slots-while-dragging", testInfo, true);
  await page.mouse.up();
  await expect(slots).toHaveCount(0);
});

test("drag a block to the open slot under another block: it becomes a parallel lane there", async ({ page }, testInfo) => {
  const before = await names(page);
  const target = page.locator('[data-testid=parallel-slot]');
  const s = (await tiles(page).nth(1).boundingBox())!;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + 14, s.y + 14, { steps: 4 });
  // the open slot under the block in slot index 3 (4th tile)
  const afterSlot = await tiles(page).nth(3).getAttribute("data-slot");
  const open = page.locator(`[data-testid=parallel-slot][data-after="${afterSlot}"]`);
  await expect(open).toBeVisible();
  const o = (await open.boundingBox())!;
  await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2, { steps: 12 });
  await page.mouse.move(o.x + o.width / 2 + 2, o.y + o.height / 2 + 2, { steps: 3 });
  await shot(page, "7-hovering-open-slot", testInfo, true);
  await page.mouse.up();
  void target;
  await expect(groups(page)).toHaveCount(1);
  const g = (await groupNames(page))[0];
  expect(g).toHaveLength(2);
  expect(g).toContain(before[1]);
  expect(g).toContain(before[3]);
  await shot(page, "8-new-lane", testInfo);
});

test("dragging a block onto itself does nothing", async ({ page }) => {
  const before = await names(page);
  await dragMouse(page, tiles(page).nth(2), tiles(page).nth(2));
  await expect(groups(page)).toHaveCount(0);
  expect(await names(page)).toEqual(before);
});

test("dropping a block of a parallel group on the gap beside its own group takes it out of the group", async ({ page }) => {
  const t = (n: string) => page.getByTestId("chain-slot").filter({ has: page.locator(".nm", { hasText: new RegExp(`^${n}$`) }) }).first();
  await t("Amp").click({ button: "right" });
  await page.getByTestId("menu-parallel").click();
  await expect(page.getByTestId("parallel-group")).toHaveCount(1);
  await t("Cab IR").hover();
  await page.mouse.down();
  await page.mouse.move(700, 120, { steps: 3 });
  const gap = await page.locator('[data-testid="wire-add"][data-wire="8"]').boundingBox(); // the gap right after the group
  expect(gap).not.toBeNull();
  await page.mouse.move(gap!.x + gap!.width / 2, gap!.y + gap!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("parallel-group")).toHaveCount(0);
  await expect(page.getByTestId("chain-slot").nth(6)).toContainText("Amp");
  await expect(page.getByTestId("chain-slot").nth(7)).toContainText("Cab IR");
});
