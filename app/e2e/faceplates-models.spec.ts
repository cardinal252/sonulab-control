// Faceplates (drawn amp/pedal controls), the Models and IRs manager and the MIDI bridge panel, in the browser
// preview with the built-in demo pedal. The desktop-only parts (TONE3000 sign-in, a real MIDI port) cannot run
// here: the browser shows why, which is what these tests check. Drags use real mouse and, on the touch
// projects, real CDP touch input.
import { expect, test, type Page } from "@playwright/test";
import { Touch, centre, openDemo, tile } from "./helpers";

async function withFaceplates(page: Page) {
  await page.addInitScript(() => localStorage.setItem("stomp.controlStyle", "faceplates"));
  await openDemo(page);
  const t = page.getByTestId("edit-toggle");
  if ((await t.getAttribute("aria-pressed")) !== "true") await t.click();
}

test.describe("faceplates", () => {
  test("an amp block shows its faceplate; a knob follows keyboard and a vertical drag", async ({ page, isMobile, hasTouch }) => {
    await withFaceplates(page);
    await tile(page, /amp|brit|clean|lead/i).first().click();
    await expect(page.getByTestId("faceplate").first()).toBeVisible();
    const knob = page.getByTestId("face-knob").first();
    await knob.scrollIntoViewIfNeeded();
    const val = async () => Number(await knob.getAttribute("aria-valuenow"));

    await knob.focus();
    await page.keyboard.press("Home");
    expect(await val()).toBe(0);
    await page.keyboard.press("End");
    expect(await val()).toBe(1);
    await page.keyboard.press("PageDown");
    expect(await val()).toBeCloseTo(0.9, 2);

    const c = await centre(knob);
    if (hasTouch || isMobile) {
      const touch = await Touch.on(page);
      await touch.drag({ x: c.x, y: c.y }, { x: c.x, y: c.y + 60 });
    } else {
      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await page.mouse.move(c.x, c.y + 60, { steps: 10 });
      await page.mouse.up();
    }
    expect(await val()).toBeLessThan(0.9); // dragging down turns it down
  });

  test("with editing locked the knobs show values but do not move", async ({ page }) => {
    await withFaceplates(page);
    await tile(page, /amp|brit|clean|lead/i).first().click();
    await page.getByTestId("edit-toggle").click(); // lock
    const knob = page.getByTestId("face-knob").first();
    await expect(knob).toHaveAttribute("aria-disabled", "true");
    const before = await knob.getAttribute("aria-valuenow");
    await knob.focus();
    await page.keyboard.press("ArrowUp");
    await expect(knob).toHaveAttribute("aria-valuenow", before!);
  });

  test("the footswitch on a pedal faceplate toggles the block", async ({ page }) => {
    await withFaceplates(page);
    await tile(page, /drive|overdrive|comp|delay|reverb/i).first().click();
    const foot = page.getByRole("button", { name: /footswitch/i }).first();
    await expect(foot).toBeVisible();
    const was = await foot.getAttribute("aria-pressed");
    await foot.click();
    await expect(foot).not.toHaveAttribute("aria-pressed", was!);
  });
});

test.describe("Models and IRs manager", () => {
  const openModels = async (page: Page) => {
    await openDemo(page);
    await page.getByTestId("open-library").click();
    await page.getByTestId("ls-tab-models").click();
    await expect(page.getByTestId("library-sheet")).toBeVisible();
  };
  test("opens from the Library, shows the files beside the pedal, and closes with Escape and with the close button", async ({ page }) => {
    await openModels(page);
    await expect(page.getByTestId("mm-pane-library")).toBeVisible();
    await expect(page.getByTestId("mm-pane-pedal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("library-sheet")).toBeHidden();
    await page.getByTestId("open-library").click();
    await page.getByTestId("ls-tab-models").click();
    await page.getByTestId("ls-close").click();
    await expect(page.getByTestId("library-sheet")).toBeHidden();
  });

  test("a click on the backdrop closes it; a click inside does not", async ({ page }) => {
    await openModels(page);
    await page.getByTestId("library-sheet").click({ position: { x: 4, y: 4 } });
    await expect(page.getByTestId("library-sheet")).toBeVisible();
    await page.getByTestId("library-scrim").click({ position: { x: 2, y: 2 } });
    await expect(page.getByTestId("library-sheet")).toBeHidden();
  });
});

test("Settings > MIDI: the live bridge says it only runs in the desktop app", async ({ page }) => {
  await openDemo(page);
  await page.getByTestId("open-settings").click();
  await page.getByRole("button", { name: "MIDI", exact: true }).or(page.getByText("MIDI", { exact: true })).first().click();
  await expect(page.getByTestId("midi-bridge")).toContainText("Only in the desktop and iPad apps");
  await expect(page.getByTestId("bridge-port")).toHaveCount(0);
});
