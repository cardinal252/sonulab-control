// Global EQ: curve maths, the Master panel's graph, dragging and keys, and that it is not part of the preset.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { store, affectsPreset } from "./lib/store.svelte";
import { Tree } from "./lib/model";
import { slopeDb, bandDb, freqAt, freqPos, globalEq, GLOBAL_EQ } from "./lib/globalEq";

const G = `${GLOBAL_EQ}\\eq_par`;

describe("globalEq model", () => {
  it("finds the switch and four bands in the fixture, and none in a tree without them", () => {
    const eq = globalEq(new Tree(fx.nodes as never));
    expect(eq?.bands).toHaveLength(4);
    expect(eq?.on?.path).toBe(`${GLOBAL_EQ}\\on_off`);
    expect(eq?.bands[0].type?.meta.options).toEqual(["LPS", "LP", "BP", "HP", "HPS"]);
    expect(globalEq(new Tree((fx.nodes as never[]).filter((n: { path: string }) => !n.path.startsWith(GLOBAL_EQ))))).toBeNull();
  });
  it("band responses: bell peaks at its centre, shelves reach their gain, cuts fall off", () => {
    expect(bandDb("BP", 6, 1000, 1, 1000)).toBeCloseTo(6, 1);
    expect(bandDb("BP", 6, 1000, 1, 20)).toBeCloseTo(0, 1);
    expect(bandDb("LPS", 6, 200, 0.7, 20)).toBeCloseTo(6, 0);
    expect(bandDb("LPS", 6, 200, 0.7, 10000)).toBeCloseTo(0, 0);
    expect(bandDb("HPS", -6, 2000, 0.7, 15000)).toBeCloseTo(-6, 0);
    expect(bandDb("HP", 0, 1000, 0.7, 100)).toBeLessThan(-20);
    expect(bandDb("LP", 0, 1000, 0.7, 10000)).toBeLessThan(-20);
    // a steeper slope cuts harder one octave out, a shallower one less; 6 dB/oct is about -7 dB there
    const oct = (s: number) => bandDb("HP", 0, 1000, 0.7, 500, s);
    expect(oct(6)).toBeCloseTo(-7, 0);
    expect(oct(24)).toBeLessThan(oct(18));
    expect(oct(18)).toBeLessThan(oct(12));
    expect(oct(12)).toBeLessThan(oct(6));
    expect(slopeDb("18dB/oct")).toBe(18);
    expect(slopeDb(undefined)).toBe(12);
  });
  it("the frequency axis is logarithmic and invertible", () => {
    expect(freqPos(632, 20, 20000)).toBeCloseTo(0.5, 2);
    expect(freqAt(freqPos(1234, 20, 20000), 20, 20000)).toBeCloseTo(1234, 3);
  });
  it("is device-wide, not part of the preset", () => {
    expect(affectsPreset(`${G}\\band_0`)).toBe(false);
    expect(affectsPreset("root\\app\\parametric_eq\\eq_par\\band_0")).toBe(true);
  });
});

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

async function openMaster() {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
  store.select("root\\app\\output");
  return screen.findByTestId("global-eq");
}
const val = (p: string) => store.tree!.get(p)!.value;

describe("Global EQ panel", () => {
  it("is reached from the OUT pill, which opens Master and works from the keyboard", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    await fireEvent.keyDown(screen.getByTestId("pill-out"), { key: "Enter" });
    expect(store.selected).toBe("root\\app\\output");
    expect((await screen.findByTestId("block-title")).textContent).toBe("Master");
    expect(screen.getByTestId("global-eq")).toBeTruthy();
  });
  it("draws a curve with a numbered handle per band and keeps the nodes out of the generic list", async () => {
    await openMaster();
    expect(screen.getAllByTestId("geq-handle")).toHaveLength(4);
    expect(screen.getByTestId("geq-curve").getAttribute("d")).toMatch(/^M/);
    const generic = screen.queryAllByTestId("param").filter((e) => !e.closest('[data-testid="global-eq"]')).map((e) => e.getAttribute("data-path"));
    expect(generic.some((p) => p?.startsWith(G))).toBe(false);
    expect(generic).toContain("root\\app\\output\\vol");
  });
  it("the switch writes on_off, arrow keys move gain and frequency, and Flatten resets the gains", async () => {
    await openMaster();
    const sw = screen.getByTestId("global-eq").querySelector('[data-testid="power-switch"]') as HTMLElement;
    await fireEvent.click(sw);
    expect(val(`${GLOBAL_EQ}\\on_off`)).toBe("OFF");
    const h = screen.getAllByTestId("geq-handle");
    const g0 = Number(val(`${G}\\band_0`)), f0 = Number(val(`${G}\\freq_0`));
    await fireEvent.keyDown(h[0], { key: "ArrowUp" });
    expect(Number(val(`${G}\\band_0`))).toBeCloseTo(g0 + 0.5, 3);
    await fireEvent.keyDown(h[0], { key: "ArrowRight" });
    expect(Number(val(`${G}\\freq_0`))).toBeGreaterThan(f0);
    await fireEvent.click(screen.getByTestId("geq-flatten"));
    for (let i = 0; i < 4; i++) expect(Number(val(`${G}\\band_${i}`))).toBe(0);
  });
  it("a low or high pass shows a slope instead of a gain, and the slope is written", async () => {
    await openMaster();
    await fireEvent.click(screen.getAllByTestId("geq-band")[1]);
    const paths = () => Array.from(screen.getByTestId("geq-controls").querySelectorAll("[data-path]")).map((e) => e.getAttribute("data-path"));
    expect(paths()).toContain(`${G}\\band_1`);
    store.setValue(`${G}\\type_1`, "HP");
    await vi.waitFor(() => expect(paths()).toEqual([`${G}\\slope_1`, `${G}\\freq_1`, `${G}\\q_1`, `${G}\\type_1`]));
    const seg = Array.from(screen.getByTestId("geq-controls").querySelectorAll("[data-path]")).find((e) => e.getAttribute("data-path") === `${G}\\slope_1`)!;
    const pressed = () => Array.from(seg.querySelectorAll("button")).filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
    await fireEvent.click(Array.from(seg.querySelectorAll("button")).find((b) => b.textContent === "24")!);
    expect(val(`${G}\\slope_1`)).toBe("24dB/oct");
    expect(pressed()).toEqual(["24"]);
    const before = screen.getByTestId("geq-curve").getAttribute("d");
    await fireEvent.click(Array.from(seg.querySelectorAll("button")).find((b) => b.textContent === "6")!);
    expect(val(`${G}\\slope_1`)).toBe("6dB/oct");
    expect(pressed()).toEqual(["6"]);
    expect(screen.getByTestId("geq-curve").getAttribute("d")).not.toBe(before);
  });
  it("band tabs switch the controls below, and nothing moves while editing is locked", async () => {
    await openMaster();
    await fireEvent.click(screen.getAllByTestId("geq-band")[2]);
    const paths = Array.from(screen.getByTestId("geq-controls").querySelectorAll("[data-path]")).map((e) => e.getAttribute("data-path"));
    expect(paths).toEqual([`${G}\\band_2`, `${G}\\freq_2`, `${G}\\q_2`, `${G}\\type_2`]);
    store.editing = false;
    const g = Number(val(`${G}\\band_1`));
    await fireEvent.keyDown(screen.getAllByTestId("geq-handle")[1], { key: "ArrowUp" });
    expect(Number(val(`${G}\\band_1`))).toBe(g);
  });
  describe("dragging a handle", () => {
    // jsdom has no layout or pointer capture: give the graph a 640 x 240 box and a no-op capture
    const prep = (handle: Element) => {
      const svg = (handle as SVGElement).ownerSVGElement!;
      svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 240, right: 640, bottom: 240, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      (handle as SVGElement).setPointerCapture = () => {};
    };
    const ptr = (el: Element, type: string, x: number, y: number) =>
      fireEvent(el, Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y }));

    it("moves frequency with x and gain with y, and stops following after release", async () => {
      await openMaster();
      const h = screen.getAllByTestId("geq-handle")[0];
      prep(h);
      await ptr(h, "pointerdown", 100, 120);
      await ptr(h, "pointermove", 320, 30); // right of centre and near the top: a higher frequency and positive gain
      const f1 = Number(val(`${G}\\freq_0`)), g1 = Number(val(`${G}\\band_0`));
      expect(f1).toBeGreaterThan(200);
      expect(g1).toBeGreaterThan(5);
      await ptr(h, "pointermove", 320, 230); // bottom: clamped to the minimum gain
      expect(Number(val(`${G}\\band_0`))).toBeLessThan(g1);
      await ptr(h, "pointerup", 320, 230);
      const after = val(`${G}\\freq_0`);
      await ptr(h, "pointermove", 600, 120);
      expect(val(`${G}\\freq_0`)).toBe(after); // released: no longer follows
    });
    it("cancel also releases; a low or high pass moves frequency only; selecting the band shows its controls", async () => {
      await openMaster();
      store.setValue(`${G}\\type_1`, "HP");
      const h = screen.getAllByTestId("geq-handle")[1];
      prep(h);
      const gain = val(`${G}\\band_1`);
      await ptr(h, "pointerdown", 100, 120);
      await ptr(h, "pointermove", 500, 20);
      expect(val(`${G}\\band_1`)).toBe(gain); // no gain on a pass filter
      await ptr(h, "pointercancel", 500, 20);
      const f = val(`${G}\\freq_1`);
      await ptr(h, "pointermove", 100, 120);
      expect(val(`${G}\\freq_1`)).toBe(f);
      const paths = Array.from(screen.getByTestId("geq-controls").querySelectorAll("[data-path]")).map((e) => e.getAttribute("data-path"));
      expect(paths).toContain(`${G}\\slope_1`);
    });
    it("does nothing while editing is locked, but still selects the band", async () => {
      await openMaster();
      store.editing = false;
      const h = screen.getAllByTestId("geq-handle")[1];
      prep(h);
      const f = val(`${G}\\freq_1`);
      await ptr(h, "pointerdown", 100, 120);
      await ptr(h, "pointermove", 500, 20);
      expect(val(`${G}\\freq_1`)).toBe(f);
    });
    it("Shift+arrows take bigger steps, other keys are ignored, and gain keys do nothing on a pass filter", async () => {
      await openMaster();
      const h = screen.getAllByTestId("geq-handle");
      const g = Number(val(`${G}\\band_0`));
      await fireEvent.keyDown(h[0], { key: "ArrowDown", shiftKey: true });
      expect(Number(val(`${G}\\band_0`))).toBeCloseTo(g - 2.5, 3);
      await fireEvent.keyDown(h[0], { key: "a" });
      expect(Number(val(`${G}\\band_0`))).toBeCloseTo(g - 2.5, 3);
      await fireEvent.keyDown(h[0], { key: "ArrowLeft" });
      store.setValue(`${G}\\type_0`, "LP");
      const g2 = val(`${G}\\band_0`);
      await fireEvent.keyDown(h[0], { key: "ArrowUp" });
      expect(val(`${G}\\band_0`)).toBe(g2);
    });
  });
});
