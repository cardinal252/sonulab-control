// Read-only pedal information in the real UI against the demo pedal: the preset summary, level meters,
// the Models and IRs room bars and the Settings headings. (The Bluetooth signal needs the desktop shell, so it is
// covered by the unit tests only.)
import { expect, test } from "@playwright/test";
import { openDemo } from "./helpers";

test("preset summary: volume, tempo, LED colour and the blocks that are on", async ({ page }) => {
  await openDemo(page);
  const sidebar = page.getByTestId("preset-list");
  if (await sidebar.evaluate((e) => e.classList.contains("closed") || e.classList.contains("drawer"))) await page.getByTestId("sidebar-toggle").click();
  const sum = page.getByTestId("preset-summary");
  await expect(sum).toBeVisible();
  await expect(page.getByTestId("sum-level")).toContainText("dB");
  await expect(page.getByTestId("sum-tempo")).toContainText("BPM");
  await expect(page.getByTestId("sum-led")).toContainText(/#[0-9A-F]{6}/);
  await expect(sum).toContainText(/\d+ of \d+ on/);
  expect(await page.getByTestId("sum-chain").locator("li").count()).toBeGreaterThan(3);
  // dismiss it; it stays away after a reload until it is shown again
  await page.getByTestId("preset-summary-hide").click();
  await expect(sum).toBeHidden();
  await page.reload();
  await page.getByTestId("connect-demo").click();
  await expect(page.getByTestId("chain")).toBeVisible();
  if (await sidebar.evaluate((e) => e.classList.contains("closed") || e.classList.contains("drawer"))) await page.getByTestId("sidebar-toggle").click();
  await expect(page.getByTestId("preset-summary")).toBeHidden();
  await page.getByTestId("preset-summary-show").click();
  await expect(page.getByTestId("preset-summary")).toBeVisible();
});

test("level meters: four bars in the top bar on a wide window, with none for a channel the pedal does not report", async ({ page }) => {
  await openDemo(page);
  const wide = (page.viewportSize()?.width ?? 0) >= 1200;
  test.skip(!wide, "the meters are in the wide layout's top bar");
  const meters = page.getByTestId("level-meters");
  await expect(meters).toBeVisible();
  await expect(meters.getByRole("meter")).toHaveCount(4);
  await expect(page.getByTestId("meter-out1")).toHaveAttribute("aria-valuenow", /-?\d/);
  await expect(page.getByTestId("meter-in2")).toHaveAttribute("data-zone", "none");
  // the demo signal moves
  const first = await page.getByTestId("meter-out1").getAttribute("aria-valuenow");
  await expect.poll(async () => page.getByTestId("meter-out1").getAttribute("aria-valuenow"), { timeout: 5000 }).not.toBe(first);
});

test("Models and IRs: slot counts next to the files and a bar per list on the pedal tab", async ({ page }) => {
  await openDemo(page);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("nav-models").click();
  await page.getByTestId("mm-tab-library").click();
  await expect(page.getByTestId("mm-room-irs")).toContainText(/\d+ of \d+ slots used/);
  await expect(page.getByTestId("mm-room-models")).toContainText(/Amp models.*Drive models/);
  await page.getByTestId("mm-tab-pedal").click();
  const bars = page.getByTestId("mm-cap");
  await expect(bars).toHaveCount(3);
  const now = Number(await bars.first().getAttribute("aria-valuenow"));
  const max = Number(await bars.first().getAttribute("aria-valuemax"));
  expect(max).toBeGreaterThan(now);
  expect(now).toBeGreaterThan(0);
});

test("Settings: group headings and a description under each section; choosing one still opens it", async ({ page }) => {
  await openDemo(page);
  await page.getByTestId("open-settings").click();
  await expect(page.getByTestId("settings")).toBeVisible();
  const narrow = (page.viewportSize()?.width ?? 0) < 600;
  if (!narrow) {
    await expect(page.getByTestId("nav-group")).toHaveText(["Sound", "Playing", "Your pedal", "This app"]);
    await expect(page.getByTestId("nav-3")).toContainText("Reference pitch, hum filter");
  } else {
    await expect(page.getByTestId("nav-group").first()).toBeHidden(); // the phone's tab row has no room for them
  }
  await page.getByTestId("nav-3").click();
  await expect(page.getByTestId("settings-title")).toHaveText("Tuner");
});
