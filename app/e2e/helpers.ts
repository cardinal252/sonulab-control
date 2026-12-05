import { expect, type CDPSession, type Locator, type Page } from "@playwright/test";

/** Connect to the built-in demo pedal and wait for the chain to render. */
export async function openDemo(page: Page) {
  await page.goto("/");
  await page.getByTestId("connect-demo").click();
  await expect(page.getByTestId("chain")).toBeVisible();
}

/** The chain block tiles, in display order. */
export const tiles = (page: Page) => page.getByTestId("chain-slot");
export const tile = (page: Page, name: string | RegExp) => page.getByTestId("chain-slot").filter({ has: page.locator(".nm", { hasText: name }) });

export async function centre(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("element has no box (not visible?)");
  return { ...b, x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Real touch input for the touch projects (Playwright has only a bare `tap`). */
export class Touch {
  private constructor(private cdp: CDPSession) {}
  static async on(page: Page) {
    return new Touch(await page.context().newCDPSession(page));
  }
  private send(type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) {
    return this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x!, y: y!, id: 1 }] });
  }
  async tap(x: number, y: number) { await this.send("touchStart", x, y); await this.send("touchEnd"); }
  async doubleTap(x: number, y: number, gapMs = 90) { await this.tap(x, y); await new Promise((r) => setTimeout(r, gapMs)); await this.tap(x, y); }
  async longPress(x: number, y: number, ms = 700) { await this.send("touchStart", x, y); await new Promise((r) => setTimeout(r, ms)); await this.send("touchEnd"); }
  /** Press and hold for `holdMs` (lifting a block), then drag to `to` and let go. `onHeld` runs while the finger is still down at the end. */
  async holdDrag(from: { x: number; y: number }, to: { x: number; y: number }, holdMs = 600, onHeld?: () => Promise<void>) {
    await this.send("touchStart", from.x, from.y);
    await new Promise((r) => setTimeout(r, holdMs));
    for (let i = 1; i <= 14; i++) {
      await this.send("touchMove", from.x + ((to.x - from.x) * i) / 14, from.y + ((to.y - from.y) * i) / 14);
      await new Promise((r) => setTimeout(r, 16));
    }
    if (onHeld) await onHeld();
    await this.send("touchEnd");
  }
  /** Drag a finger in `steps` moves so pointermove handlers (and scrolling) see a gesture, not a jump. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
    await this.send("touchStart", from.x, from.y);
    for (let i = 1; i <= steps; i++) {
      await this.send("touchMove", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
      await new Promise((r) => setTimeout(r, 16));
    }
    await this.send("touchEnd");
  }
}

/** Mouse drag with enough intermediate moves, and a final wiggle on the target, for HTML5 drag-and-drop to register. */
export async function dragMouse(page: Page, from: Locator, to: Locator | (() => Locator)) {
  const s = await centre(from);
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move(s.x + 10, s.y + 10, { steps: 4 });
  const target = typeof to === "function" ? to() : to; // resolved after the drag starts (the bin only exists then)
  await expect(target).toBeVisible();
  const t = await centre(target);
  await page.mouse.move(t.x, t.y, { steps: 12 });
  await page.mouse.move(t.x + 2, t.y + 2, { steps: 3 });
  await page.mouse.up();
}
