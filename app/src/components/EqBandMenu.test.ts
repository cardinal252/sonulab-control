// The EQ band right-click menu: open, keyboard/pointer dismissal, and the two reset actions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import * as eq from "../lib/eqBand";
import EqBandMenu from "./EqBandMenu.svelte";

const menu = { x: 10, y: 20, base: "root\\app\\peq", index: 1 };
beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
});
afterEach(async () => { cleanup(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function open(hasGain: boolean) {
  vi.spyOn(eq, "bandHasGain").mockReturnValue(hasGain);
  const reset = vi.spyOn(store, "resetEqBand").mockResolvedValue(true);
  const r = render(EqBandMenu, { menu: { ...menu } });
  await tick();
  return { r, reset };
}

describe("EqBandMenu", () => {
  it("shows nothing without a menu", () => {
    render(EqBandMenu, { menu: null });
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
  it("offers both actions when the band has gain, focuses the first, and resets gain", async () => {
    const { reset } = await open(true);
    const m = screen.getByTestId("eq-band-menu");
    expect(m.getAttribute("aria-label")).toBe("Band 2 actions");
    expect(m.getAttribute("style")).toMatch(/left: 10px; top: 20px/);
    await Promise.resolve();
    expect(document.activeElement).toBe(screen.getByTestId("eqmenu-gain"));
    await fireEvent.click(screen.getByTestId("eqmenu-gain"));
    expect(reset).toHaveBeenCalledWith("root\\app\\peq", 1, "gain");
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
  it("hides the gain action for a band without gain, and resets the whole band", async () => {
    const { reset } = await open(false);
    expect(screen.queryByTestId("eqmenu-gain")).toBeNull();
    await fireEvent.click(screen.getByTestId("eqmenu-band"));
    expect(reset).toHaveBeenCalledWith("root\\app\\peq", 1, "band");
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
  it("closes on Escape (and only Escape), scroll and resize", async () => {
    await open(true);
    await fireEvent.keyDown(window, { key: "a" });
    expect(screen.queryByTestId("eq-band-menu")).not.toBeNull();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
    cleanup();
    await open(true);
    await fireEvent.scroll(window);
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
    cleanup();
    await open(true);
    await fireEvent(window, new Event("resize"));
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
  it("ignores the click that opened it, closes on a later outside click or a context click", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    await open(true);
    const scrim = () => document.querySelector(".scrim") as HTMLElement;
    await fireEvent.click(scrim());
    expect(screen.queryByTestId("eq-band-menu")).not.toBeNull();
    vi.setSystemTime(2000);
    await fireEvent.click(scrim());
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
    cleanup();
    await open(true);
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    scrim().dispatchEvent(ev);
    await tick();
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
});
