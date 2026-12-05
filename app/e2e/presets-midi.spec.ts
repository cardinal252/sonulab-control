// Newer flows against the built-in demo pedal: create and delete presets (with keyboard and touch-sized
// targets), the MIDI test screen, Live knob assignment and the Wi-Fi card. The demo is the simulator, so the
// hardware write gate allows these; on a real pedal they are refused (see docs/write-policy.md).
import { expect, test, type Page } from "@playwright/test";
import { openDemo } from "./helpers";

test.beforeEach(async ({ page }) => { await openDemo(page); });

const unlock = async (page: Page) => {
  const t = page.getByTestId("edit-toggle");
  if ((await t.getAttribute("aria-pressed")) !== "true") await t.click();
};
async function settings(page: Page, section: string) {
  await page.getByTestId("open-settings").click();
  await page.getByRole("button", { name: section, exact: true }).or(page.getByText(section, { exact: true })).first().click();
}

test.describe("presets: create and delete", () => {
  test("an empty slot opens the name dialog; Escape cancels, Enter stores and selects the new preset", async ({ page }) => {
    await unlock(page);
    const list = page.getByTestId("preset-list");
    const empty = list.getByTestId("preset-empty").first();
    await empty.click();
    const dialog = page.getByTestId("name-dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await empty.click();
    await page.getByTestId("name-input").fill("E2E Lead");
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(list.getByTestId("preset-item").filter({ hasText: "E2E Lead" })).toHaveAttribute("aria-current", "true");
  });

  test("a blank name cannot be stored", async ({ page }) => {
    await unlock(page);
    await page.getByTestId("preset-list").getByTestId("preset-empty").first().click();
    await page.getByTestId("name-input").fill("   ");
    await expect(page.getByTestId("name-ok")).toBeDisabled();
    await page.getByTestId("name-cancel").click();
    await expect(page.getByTestId("name-dialog")).toBeHidden();
  });

  test("delete (right-click menu) asks first (focus on Cancel, Tab stays inside), then empties the slot", async ({ page }) => {
    await unlock(page);
    const list = page.getByTestId("preset-list");
    const before = await list.getByTestId("preset-item").count();
    const row = list.getByTestId("preset-drop").filter({ has: page.getByTestId("preset-item") }).last();
    const name = (await row.getByTestId("preset-item").locator(".nm").textContent())!;
    const deleteViaMenu = async () => {
      await row.getByTestId("preset-item").click({ button: "right" });
      await page.getByTestId("pmenu-delete").click();
    };
    await deleteViaMenu();
    const dlg = page.getByTestId("delete-dialog");
    await expect(dlg).toContainText(name);
    await expect(page.getByTestId("delete-cancel")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("delete-confirm")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("delete-cancel")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(list.getByTestId("preset-item")).toHaveCount(before);

    await deleteViaMenu();
    await page.getByTestId("delete-confirm").click();
    await expect(dlg).toBeHidden();
    await expect(list.getByTestId("preset-item")).toHaveCount(before - 1);
  });
});

test.describe("Settings > MIDI", () => {
  test("sends a program change and a CC and logs what the pedal did", async ({ page }) => {
    await unlock(page);
    await settings(page, "MIDI");
    await expect(page.getByTestId("midi-test")).toBeVisible();
    await page.getByTestId("midi-kind-pc").click();
    await page.getByTestId("midi-number").fill("2");
    await page.getByTestId("midi-number").press("Tab");
    await page.getByTestId("midi-send").click();
    await expect(page.getByTestId("midi-log-row").first()).toContainText("PC 2 on channel 1");

    await page.getByTestId("midi-kind-cc").click();
    await page.getByTestId("midi-number").fill("20");
    await page.getByTestId("midi-number").press("Tab");
    await page.getByTestId("midi-value").fill("200"); // clamped to 127
    await page.getByTestId("midi-value").press("Tab");
    await expect(page.getByTestId("midi-value")).toHaveValue("127");
    await page.getByTestId("midi-send").click();
    await expect(page.getByTestId("midi-log-row").first()).toContainText("CC 20 = 127");

    await page.getByTestId("midi-channel").fill("9");
    await page.getByTestId("midi-channel").press("Tab");
    await page.getByTestId("midi-send").click();
    await expect(page.getByTestId("midi-log-row").first()).toContainText("listens on channel 1");
  });

  test("Send is disabled while editing is locked, and nothing is logged", async ({ page }) => {
    const t = page.getByTestId("edit-toggle");
    if ((await t.getAttribute("aria-pressed")) === "true") await t.click(); // the demo may start unlocked
    await settings(page, "MIDI");
    await expect(page.getByTestId("midi-test-note")).toContainText("Turn on editing to send");
    await expect(page.getByTestId("midi-send")).toBeDisabled();
    await expect(page.getByTestId("midi-log-row")).toHaveCount(0);
  });

  test("Live knobs can be reassigned only with Development features on", async ({ page }) => {
    await unlock(page);
    await settings(page, "MIDI");
    await expect(page.getByTestId("knob-row")).toHaveCount(4);
    await expect(page.getByTestId("knob-select").first()).toBeDisabled();
    await page.getByTestId("settings-done").click();
    await settings(page, "About");
    await page.getByTestId("dev-switch").click();
    await page.getByTestId("settings-done").click();
    await settings(page, "MIDI");
    const sel = page.getByTestId("knob-select").first();
    await expect(sel).toBeEnabled();
    const option = sel.locator("option").nth(2);
    await sel.selectOption({ index: 2 });
    await expect(sel).toHaveValue((await option.getAttribute("value"))!);
  });
});

test("Settings > Device: the Wi-Fi card keeps the join button off until a name is typed", async ({ page }) => {
  await settings(page, "Device");
  const card = page.getByTestId("wifi-card");
  await card.scrollIntoViewIfNeeded();
  await expect(page.getByTestId("wifi-join")).toBeDisabled();
  await page.getByTestId("wifi-ssid").fill("Home");
  await expect(page.getByTestId("wifi-join")).toBeEnabled();
  await expect(page.getByTestId("wifi-password")).toHaveAttribute("type", "password");
});
