// Direct numeric entry, fine steps and reset for volume, level and tempo (GitHub issue 11).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import fx from "../public/tree.json";
import BottomBar from "./components/BottomBar.svelte";
import Dial from "./components/Dial.svelte";
import MasterCluster from "./components/MasterCluster.svelte";
import { store } from "./lib/store.svelte";
import { limitRise, parseEntry, stepValue, WheelAccumulator } from "./lib/valueedit";

const T = { meta: { min: 30, max: 240, def: 120, unit: "BPM", decimals: 1 } };
const V = { meta: { min: 0, max: 100, def: 50, unit: "%", decimals: 0 } };

describe("valueedit helpers", () => {
  it("accepts both decimal separators and a unit suffix; a bare number in a percent field is percent", () => {
    expect(parseEntry(T, "14,7")).toEqual({ error: "Must be between 30 and 240 BPM" });
    expect(parseEntry(T, "98,7")).toEqual({ value: 98.7 });
    expect(parseEntry(T, "98.7 bpm")).toEqual({ value: 98.7 });
    expect(parseEntry(V, "42")).toEqual({ value: 42 });
    expect(parseEntry(V, "42%")).toEqual({ value: 42 });
  });
  it("rejects junk and out-of-range values, and rounds to the supported precision", () => {
    for (const bad of ["", "abc", "1e2", "12.3.4", "1,2,3", "300"]) expect("error" in parseEntry(T, bad)).toBe(true);
    expect(parseEntry(T, "120.26")).toEqual({ value: 120.26 });
    expect(parseEntry(T, "120.267")).toEqual({ value: 120.27 });
  });
  it("steps one whole unit or a tenth of one, clamped", () => {
    expect(stepValue(T, 120, 1, false)).toBe(120.1);
    expect(stepValue(T, 120, 1, true)).toBe(120.01);
    const hz = { meta: { min: 20, max: 20000, decimals: 0 } }, q = { meta: { min: 0.1, max: 10, decimals: 2 } };
    expect(stepValue(hz, 375, 1, false)).toBe(376);
    expect(stepValue(hz, 375, -1, true)).toBe(374.9);
    expect(stepValue(q, 0.7, 1, false)).toBe(0.71);
    expect(stepValue(q, 0.7, 1, true)).toBe(0.701);
    expect(stepValue(V, 50, -1, false)).toBe(49);
    expect(stepValue(V, 50, 1, true)).toBe(50.1);
    expect(stepValue(V, 100, 1, false)).toBe(100);
  });
  it("cuts big upward jumps in output level only", () => {
    const vol = { path: "root\\app\\output\\vol", ...V };
    expect(limitRise(vol, 10, 90).value).toBe(30);
    expect(limitRise(vol, 10, 20)).toEqual({ value: 20 });
    expect(limitRise(vol, 90, 10)).toEqual({ value: 10 });
    expect(limitRise({ path: "root\\app\\output\\tempo_bpm", ...T }, 60, 240)).toEqual({ value: 240 });
  });
  it("turns a stream of small wheel deltas into steps", () => {
    const w = new WheelAccumulator();
    expect(w.add(-15)).toBe(0);
    expect(w.add(-30)).toBe(1);
    expect(w.add(100)).toBe(-2);
  });
});

describe("editing the values in place", () => {
  beforeEach(async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
    await store.connect("sim");
    store.editing = true;
  });
  afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); });
  const tempo = () => Number(store.tree!.get("root\\app\\output\\tempo_bpm")!.value);
  const level = () => Number(store.tree!.get("root\\app\\output\\pst\\level")!.value);
  const vol = () => Number(store.tree!.get("root\\app\\output\\vol")!.value);

  it("Enter opens the field; Up/Down and Cmd+Up/Down edit the draft; Enter commits, only that value changes", async () => {
    render(MasterCluster);
    const before = { vol: vol(), level: level() };
    await fireEvent.keyDown(screen.getByTestId("master-tempo"), { key: "Enter" });
    const input = screen.getByTestId("master-tempo-input") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "100,0" } });
    await fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("100.1");
    await fireEvent.keyDown(input, { key: "ArrowUp", metaKey: true });
    expect(input.value).toBe("100.11");
    expect(tempo()).not.toBe(100.11); // nothing sent while typing
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByTestId("master-tempo-input")).toBeNull();
    await vi.waitFor(() => expect(tempo()).toBeCloseTo(100.11, 5));
    expect(vol()).toBe(before.vol);
    expect(level()).toBe(before.level);
  });

  it("Escape cancels without sending; an invalid entry is rejected and stays open", async () => {
    render(MasterCluster);
    const t0 = tempo();
    await fireEvent.contextMenu(screen.getByTestId("master-tempo"));
    let input = screen.getByTestId("master-tempo-input") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "99" } });
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("master-tempo-input")).toBeNull();
    expect(tempo()).toBe(t0);
    await fireEvent.contextMenu(screen.getByTestId("master-tempo"));
    input = screen.getByTestId("master-tempo-input") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "9999" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("master-tempo-error")).toBeTruthy();
    expect(tempo()).toBe(t0);
  });

  it("double-click restores the documented default; the wheel steps, Cmd finer", async () => {
    render(MasterCluster);
    await fireEvent.doubleClick(screen.getByTestId("master-tempo"));
    await vi.waitFor(() => expect(tempo()).toBe(120));
    await fireEvent.wheel(screen.getByTestId("master-tempo"), { deltaY: -40 });
    await vi.waitFor(() => expect(tempo()).toBe(120.1));
    await fireEvent.wheel(screen.getByTestId("master-tempo"), { deltaY: 40, metaKey: true });
    await vi.waitFor(() => expect(tempo()).toBe(120.09));
  });

  it("does nothing while editing is locked", async () => {
    store.editing = false;
    render(MasterCluster);
    const t0 = tempo();
    await fireEvent.doubleClick(screen.getByTestId("master-tempo"));
    await fireEvent.contextMenu(screen.getByTestId("master-tempo"));
    expect(screen.queryByTestId("master-tempo-input")).toBeNull();
    expect(tempo()).toBe(t0);
  });

  it("preset level and a big volume jump in the bottom bar are limited", async () => {
    render(BottomBar);
    await fireEvent.contextMenu(screen.getByTestId("preset-level"));
    const input = screen.getByTestId("preset-level-input") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "-3,5" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => expect(level()).toBe(-3.5));
    await fireEvent.doubleClick(screen.getByTestId("preset-level")); // 0 dB is +3.5 only
    await vi.waitFor(() => expect(level()).toBe(0));
    await fireEvent.contextMenu(screen.getByTestId("preset-level"));
    const i2 = screen.getByTestId("preset-level-input") as HTMLInputElement;
    await fireEvent.input(i2, { target: { value: "20" } });
    await fireEvent.keyDown(i2, { key: "Enter" });
    await vi.waitFor(() => expect(level()).toBe(6));
  });
});

describe("values under dials, sliders and faders", () => {
  beforeEach(async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
    await store.connect("sim");
    store.editing = true;
  });
  afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); });

  it("a dial's value takes typed entry and reset, and changes only that parameter", async () => {
    const node = [...store.tree!.nodes.values()].find((n) => n.type === "float" && n.path.startsWith("root\\app\\") && typeof n.meta.def === "number" && n.meta.max > 1 && n.meta.decimals !== 0)!;
    const other = [...store.tree!.nodes.values()].find((n) => n.type === "float" && n.path !== node.path)!;
    const o0 = other.value;
    render(Dial, { node });
    await fireEvent.contextMenu(screen.getByTestId("dial-value"));
    const input = screen.getByTestId("dial-value-input") as HTMLInputElement;
    const target = Math.min(Number(node.meta.max), Number(node.meta.min ?? 0) + 1);
    await fireEvent.input(input, { target: { value: String(target).replace(".", ",") } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await vi.waitFor(() => expect(Number(store.tree!.get(node.path)!.value)).toBeCloseTo(target, 2));
    await fireEvent.doubleClick(screen.getByTestId("dial-value"));
    await vi.waitFor(() => expect(Number(store.tree!.get(node.path)!.value)).toBeCloseTo(Number(node.meta.def), 2));
    expect(store.tree!.get(other.path)!.value).toBe(o0);
  });
});
