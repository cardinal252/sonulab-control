// Safari engine (the iPad app's web view uses WebKit): connect, select, toggle, edit, Live mode.
import { expect, test } from "@playwright/test";
import { openDemo, tiles } from "./helpers";

test("WebKit: connect to the demo, select and toggle a block, open Live mode", async ({ page }) => {
  await openDemo(page);
  const t = tiles(page).first();
  await t.click();
  await expect(page.getByTestId("editor-dock")).toBeVisible();
  const led = await t.locator(".led").getAttribute("class");
  await t.dblclick();
  await expect(t.locator(".led")).not.toHaveClass(led!);
  await page.getByTestId("live").click();
  await expect(page.getByTestId("live-view")).toBeVisible();
});
