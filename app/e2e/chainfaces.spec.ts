// Chain "Faces" view: the faceplates in a sideways-scrolling strip, as the alternative to the tile grid.
import { expect, test } from "@playwright/test";
import { openDemo } from "./helpers";

test.beforeEach(async ({ page }) => { await openDemo(page); });

test("Grid is the default; Faces shows a plate per block and Grid brings the tiles back", async ({ page }) => {
  await expect(page.getByTestId("chain-faces")).toHaveCount(0);
  const tileCount = await page.getByTestId("chain-slot").count();
  await page.getByRole("button", { name: "Faces", exact: true }).click();
  await expect(page.getByTestId("chain-faces")).toBeVisible();
  await expect(page.getByTestId("face-chip")).not.toHaveCount(0);
  await page.getByRole("button", { name: "Grid", exact: true }).click();
  await expect(page.getByTestId("chain-faces")).toHaveCount(0);
  await expect(page.getByTestId("chain-slot")).toHaveCount(tileCount);
});

test("the strip scrolls sideways, a chip jumps to its block and the choice is remembered", async ({ page }) => {
  await page.getByRole("button", { name: "Faces", exact: true }).click();
  const strip = page.getByTestId("face-strip");
  await expect(strip).toBeVisible();
  const chips = page.getByTestId("face-chip");
  const last = chips.last();
  await last.click();
  await expect(last).toHaveAttribute("aria-current", "true");
  await expect.poll(() => strip.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0); // the scroll is animated
  await page.getByRole("button", { name: "Previous block" }).click();
  await expect(last).toHaveAttribute("aria-current", "false");
  await page.reload();
  await page.getByTestId("connect-demo").click();
  await expect(page.getByTestId("chain-faces")).toBeVisible();
});

test("zoom steps from 75 % and Open panel selects the block", async ({ page }) => {
  await page.getByRole("button", { name: "Faces", exact: true }).click();
  await expect(page.getByTestId("zoom-level")).toHaveText("75%");
  await page.getByTestId("zoom-in").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("88%");
  await page.getByTestId("zoom-out").click();
  await page.getByTestId("zoom-out").click();
  await expect(page.getByTestId("zoom-level")).toHaveText("63%");
  await page.getByTestId("face-open").first().click();
  await expect(page.getByTestId("block-title")).toBeVisible();
});
