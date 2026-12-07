// Per-band EQ resets: "Reset gain to 0 dB" versus "Reset band", on the Parametric EQ block (undoable, marks the
// preset Edited, never saves) and on the device-wide Global EQ (not part of the preset, so not in undo).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store } from "./lib/store.svelte";
import { Tree } from "./lib/model";
import { bandOf, bandResetChanges, bandHasGain } from "./lib/eqBand";
import { GLOBAL_EQ_BANDS } from "./lib/globalEq";

const P = "root\\app\\parametric_eq\\eq_par";
const val = (p: string) => store.tree!.get(p)!.value;
const FIELDS = ["band", "freq", "q", "type", "slope"];
const snapshot = (base: string) => Object.fromEntries([0, 1, 2, 3].flatMap((i) => FIELDS.map((f) => [`${f}_${i}`, val(`${base}\\${f}_${i}`)])));

describe("band reset plan", () => {
  const tree = () => new Tree(structuredClone(fx.nodes) as never);
  it("finds a band from any of its parameter paths", () => {
    expect(bandOf(`${P}\\q_2`)).toEqual({ base: P, index: 2 });
    expect(bandOf("root\\app\\parametric_eq\\on_off")).toBeNull();
  });
  it("gain reset changes only the gain, and is empty when already 0 or when the type has no gain", () => {
    const t = tree();
    t.apply([{ path: `${P}\\band_1`, value: 6 }, { path: `${P}\\freq_1`, value: 900 }]);
    expect(bandResetChanges(t, P, 1, "gain")).toEqual([{ path: `${P}\\band_1`, value: 0 }]);
    expect(bandResetChanges(t, P, 0, "gain")).toEqual([]);
    t.apply([{ path: `${P}\\type_1`, value: "HP" }]);
    expect(bandHasGain(t, P, 1)).toBe(false);
    expect(bandResetChanges(t, P, 1, "gain")).toEqual([]);
  });
  it("band reset restores that band's documented defaults only", () => {
    const t = tree();
    t.apply([{ path: `${P}\\band_1`, value: 6 }, { path: `${P}\\freq_1`, value: 900 }, { path: `${P}\\q_1`, value: 3 }, { path: `${P}\\type_1`, value: "HP" }, { path: `${P}\\slope_1`, value: "24dB/oct" }, { path: `${P}\\band_2`, value: 4 }]);
    const c = bandResetChanges(t, P, 1, "band");
    expect(c.map((x) => x.path).sort()).toEqual(FIELDS.map((f) => `${P}\\${f}_1`).sort());
    expect(c.find((x) => x.path.endsWith("freq_1"))!.value).toBe(400);
    expect(c.find((x) => x.path.endsWith("type_1"))!.value).toBe("BP");
  });
});

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

async function open(path: string) {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
  store.select(path);
}

describe("Parametric EQ block", () => {
  it("resets one band's gain, then the whole band as one undo step, leaving other bands and the saved preset alone", async () => {
    await open("root\\app\\parametric_eq");
    const rows = await screen.findByTestId("eq-bands");
    expect(rows).toBeTruthy();
    store.setValue(`${P}\\band_1`, 6); store.setValue(`${P}\\freq_1`, 900); store.setValue(`${P}\\q_1`, 3);
    store.setValue(`${P}\\band_2`, -4); store.setValue(`${P}\\freq_2`, 2000);
    await vi.waitFor(() => expect(val(`${P}\\freq_2`)).toBe(2000));
    const before = snapshot(P);
    const save = vi.spyOn(store, "savePreset");

    const gain = rows.querySelectorAll('[data-testid="eq-band-actions"]')[1].querySelector('[data-testid="eq-reset-gain"]') as HTMLElement;
    await fireEvent.click(gain);
    await vi.waitFor(() => expect(val(`${P}\\band_1`)).toBe(0));
    expect(snapshot(P)).toEqual({ ...before, band_1: 0 });
    expect(store.dirty).toBe(true);
    expect(save).not.toHaveBeenCalled();

    const mid = snapshot(P);
    await fireEvent.click(rows.querySelectorAll('[data-testid="eq-reset-band"]')[1]);
    await vi.waitFor(() => expect(store.undoLabel).toContain("Reset band"));
    expect(snapshot(P)).toEqual({ ...mid, freq_1: 400, q_1: 0.7 });

    await store.undo();
    expect(snapshot(P)).toEqual(mid);
    await store.undo();
    expect(snapshot(P)).toEqual(before);
  });
  it("hides the gain action for a cut, and the right-click menu offers the same two actions", async () => {
    await open("root\\app\\parametric_eq");
    const rows = await screen.findByTestId("eq-bands");
    store.setValue(`${P}\\type_0`, "HP");
    await vi.waitFor(() => expect(rows.querySelectorAll('[data-testid="eq-band-actions"]')[0].querySelector('[data-testid="eq-reset-gain"]')).toBeNull());
    expect(rows.querySelectorAll('[data-testid="eq-band-actions"]')[1].querySelector('[data-testid="eq-reset-gain"]')).toBeTruthy();
    const dial = Array.from(document.querySelectorAll<HTMLElement>("[data-path]")).find((e) => e.dataset.path === `${P}\\freq_1`)!;
    await fireEvent.contextMenu(dial, { clientX: 50, clientY: 50 });
    const menu = await screen.findByTestId("eq-band-menu");
    expect(menu.getAttribute("aria-label")).toBe("Band 2 actions");
    expect(screen.getByTestId("eqmenu-gain")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("eq-band-menu")).toBeNull();
  });
  it("does nothing while editing is locked", async () => {
    await open("root\\app\\parametric_eq");
    await screen.findByTestId("eq-bands");
    store.setValue(`${P}\\band_1`, 6);
    await vi.waitFor(() => expect(val(`${P}\\band_1`)).toBe(6));
    store.editing = false;
    await store.resetEqBand(P, 1, "gain");
    expect(val(`${P}\\band_1`)).toBe(6);
  });
});

describe("Global EQ", () => {
  it("resets a band from its handle's menu without touching other bands or the preset's Edited state", async () => {
    await open("root\\app\\output");
    await screen.findByTestId("global-eq");
    const G = GLOBAL_EQ_BANDS;
    const before = snapshot(G);
    const h = screen.getAllByTestId("geq-handle");
    await fireEvent.contextMenu(h[0], { clientX: 40, clientY: 40 });
    await fireEvent.click(await screen.findByTestId("eqmenu-gain"));
    await vi.waitFor(() => expect(val(`${G}\\band_0`)).toBe(0));
    expect(snapshot(G)).toEqual({ ...before, band_0: 0 });
    expect(store.dirty).toBe(false);
    store.setValue(`${G}\\freq_1`, 777);
    await vi.waitFor(() => expect(val(`${G}\\freq_1`)).toBe(777));
    await fireEvent.click(screen.getAllByTestId("geq-band")[1]);
    await fireEvent.click(screen.getByTestId("eq-reset-band"));
    await vi.waitFor(() => expect(val(`${G}\\freq_1`)).toBe(400));
    expect(val(`${G}\\band_0`)).toBe(0);
    expect(val(`${G}\\band_2`)).toBe(before.band_2);
  });
});
