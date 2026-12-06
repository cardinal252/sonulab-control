// Faceplate control style: which blocks get a drawn amp or pedal, and that the drawn controls work.
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import { Tree } from "./lib/model";
import { ampFamily, faceFor, facePaths } from "./lib/faceplates";
import { loadControlStyle } from "./lib/prefs";
import { store } from "./lib/store.svelte";

const A = "root\\app\\";
const tree = () => new Tree(fx.nodes as any);

describe("faceFor", () => {
  it("picks an amp family from the model name; an unknown name gets the generic one, no name gets none", () => {
    expect(ampFamily("CR - British Clean")).toBe("british");
    expect(ampFamily("CR - British 900")).toBe("british");
    expect(ampFamily("CR - American Clean")).toBe("american");
    expect(ampFamily("CR - Cali")).toBe("cali");
    expect(ampFamily("CR - MT Zone")).toBe("cali");
    expect(ampFamily("My own capture")).toBe("cali");
    expect(ampFamily(undefined)).toBeNull();
  });
  it("the amp has its five controls: gain, bass, middle, treble, volume", () => {
    const f = faceFor(tree(), `${A}amp`, "Amp")!;
    expect(f.kind).toBe("amp");
    expect(f.family).toBe("british");
    expect(f.knobs.map((k) => k.legend)).toEqual(["GAIN", "BASS", "MIDDLE", "TREBLE", "VOLUME"]);
    expect(f.knobs.map((k) => k.path.split("\\").pop())).toEqual(["gain", "low", "mid", "treble", "lvl"]);
  });
  it("an amp model it does not know by name still gets a faceplate", () => {
    const t = tree();
    t.apply([{ path: `${A}amp\\model`, value: "Some capture" }]);
    expect(faceFor(t, `${A}amp`, "Amp")?.kind).toBe("amp");
  });
  it("effects are pedals in their chain colour, with only their own controls on the box", () => {
    const t = tree();
    const comp = faceFor(t, `${A}comp`, "Compressor")!;
    expect(comp).toMatchObject({ kind: "pedal", cat: "comp", title: "Compressor" });
    expect(comp.knobs).toHaveLength(4);
    expect(faceFor(t, `${A}delay`, "Delay")!.knobs.map((k) => k.legend)).toEqual(["TIME", "FEEDBACK", "DRY-WET", "LEVEL"]);
    expect(faceFor(t, `${A}drive`, "Overdrive")!.knobs).toHaveLength(3);
    expect(facePaths(comp).has(comp.knobs[0].path)).toBe(true);
  });
  it("the wah is a treadle plus its three knobs; Virtual Capo is one big knob; Dual Detune keeps the dials", () => {
    const t = tree();
    const wah = faceFor(t, `${A}exp\\wfolder`, "Wah")!;
    expect(wah.kind).toBe("wah");
    expect(wah.cat).toBe("expr");
    expect(wah.treadle).toBe(`${A}exp\\wfolder\\pos`);
    expect(faceFor(t, `${A}pitch`, "Virtual Capo")).toMatchObject({ kind: "pedal", big: true });
    t.apply([{ path: `${A}pitch\\v2folder\\on_off`, value: "ON" }]);
    expect(faceFor(t, `${A}pitch`, "Dual Detune")).toBeNull();
  });
  it("blocks with no drawing (cab, parametric EQ) return null; the EQ is its bands and level", () => {
    const t = tree();
    for (const k of ["ir", "parametric_eq", "crossover", "pickup"]) expect(faceFor(t, `${A}${k}`, k)).toBeNull();
    const eq = faceFor(t, `${A}eq`, "EQ");
    expect(eq?.kind).toBe("geq");
    expect(eq?.knobs.length).toBeGreaterThan(1);
    expect(eq?.level).toMatch(/eq_nbands\\level$/);
    expect(facePaths(eq!).has(eq!.level!)).toBe(true);
  });
});

describe("Dual Amp", () => {
  it("the amp's face carries the second amp, its pans and its own paths", () => {
    const f = faceFor(tree(), `${A}amp`, "Amp")!;
    expect(f.second?.tag).toBe("AMP 2");
    expect(f.second?.knobs.map((k) => k.path.split("\\").slice(-2).join("\\"))).toEqual(["nam2\\gain", "nam2\\low", "nam2\\mid", "nam2\\treble", "nam2\\lvl"]);
    expect(f.dual?.pans.map((p) => p.split("\\").pop())).toEqual(["pan1", "pan2"]);
    const hidden = facePaths(f);
    for (const r of ["on_off", "model", "pan1", "pan2", "gain"]) expect(hidden.has(`${A}amp\\nam2\\${r}`)).toBe(true);
  });
  it("a pedal without a Dual Amp has no second plate", () => {
    const t = new Tree((fx.nodes as any[]).filter((n) => !n.path.startsWith(`${A}amp\\nam2`)));
    const f = faceFor(t, `${A}amp`, "Amp")!;
    expect(f.second).toBeUndefined();
    expect(f.dual).toBeUndefined();
  });
});

describe("the Faceplates control style", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
  afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); localStorage.clear(); store.controlStyle = "sliders"; });

  it("is remembered, and an unknown stored value falls back to dials", () => {
    localStorage.setItem("stomp.controlStyle", "faceplates");
    expect(loadControlStyle()).toBe("faceplates");
    localStorage.setItem("stomp.controlStyle", "nonsense");
    expect(loadControlStyle()).toBe("dials");
  });

  async function open(path: string) {
    store.controlStyle = "faceplates";
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    store.select(path);
    await tick();
  }

  it("is chosen in Settings > Theme", async () => {
    render(App);
    await fireEvent.click(screen.getByTestId("connect-demo"));
    await screen.findByTestId("chain");
    await fireEvent.click(screen.getByTestId("open-settings"));
    await screen.findByTestId("settings");
    await fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    const group = screen.getByRole("group", { name: "Default control style" });
    await fireEvent.click(Array.from(group.querySelectorAll("button")).find((b) => b.textContent === "Faceplates")!);
    expect(localStorage.getItem("stomp.controlStyle")).toBe("faceplates");
    expect(store.controlStyle).toBe("faceplates");
  });

  it("draws the amp, with the knobs working from the keyboard", async () => {
    await open(`${A}amp`);
    const plate = await screen.findByTestId("faceplate");
    expect(plate.getAttribute("data-face")).toBe("british");
    const knobs = screen.getAllByTestId("face-knob");
    expect(knobs).toHaveLength(5);
    const gain = knobs.find((k) => k.getAttribute("aria-label") === "Gain")!;
    await fireEvent.keyDown(gain, { key: "End" });
    await waitFor(() => expect(gain.getAttribute("aria-valuenow")).toBe("1"));
  });

  it("the knobs on the faceplate are not listed again below it, but the other controls still are", async () => {
    await open(`${A}amp`);
    await screen.findByTestId("faceplate");
    const paths = screen.getAllByTestId("param").map((p) => p.getAttribute("data-path"));
    expect(paths).not.toContain(`${A}amp\\gain`);
    expect(paths).toContain(`${A}amp\\model`);
  });

  it("the Dual Amp is one switch while off, and opens its own plate and pans when switched on", async () => {
    await open(`${A}amp`);
    await screen.findByTestId("faceplate");
    const section = screen.getByTestId("dual-amp");
    expect(screen.queryByTestId("faceplate-2")).toBeNull();
    const sw = section.querySelector('[role="switch"]') as HTMLButtonElement;
    if (sw.getAttribute("aria-checked") !== "true") await fireEvent.click(sw);
    const second = await screen.findByTestId("faceplate-2");
    expect(second.querySelectorAll('[data-testid="face-knob"]')).toHaveLength(5);
    expect(screen.getByTestId("dual-pans")).toBeTruthy();
    expect(screen.getAllByTestId("faceplate")).toHaveLength(1);
    const paths = screen.getAllByTestId("param").map((p) => p.getAttribute("data-path"));
    expect(paths).not.toContain(`${A}amp\\nam2\\gain`);
  });

  it("a pedal's footswitch turns the block on and off", async () => {
    await open(`${A}comp`);
    const foot = await screen.findByTestId("footswitch");
    const before = foot.getAttribute("aria-pressed");
    await fireEvent.click(foot);
    await waitFor(() => expect(foot.getAttribute("aria-pressed")).not.toBe(before));
  });

  it("the wah treadle is a slider on the wah's position", async () => {
    await open(`${A}exp`);
    await store.setValue(`${A}exp\\wfolder\\on_off`, "ON");
    const treadle = await screen.findByTestId("face-treadle");
    expect(treadle.getAttribute("role")).toBe("slider");
    await fireEvent.keyDown(treadle, { key: "Home" });
    await waitFor(() => expect(treadle.getAttribute("aria-valuenow")).toBe("0"));
  });

  it("the EQ is drawn as a graphic EQ: a fader per band that sets the node", async () => {
    await open(`${A}eq`);
    const faders = await screen.findAllByTestId("face-fader");
    expect(faders.length).toBeGreaterThan(1);
    await fireEvent.keyDown(faders[0], { key: "End" });
    await waitFor(() => expect(faders[0].getAttribute("aria-valuenow")).toBe("1"));
    faders[0].getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 38, width: 38, x: 0, y: 0, toJSON() {} });
    await fireEvent.pointerDown(faders[0], { clientY: 75, pointerId: 1 });
    await fireEvent.pointerMove(faders[0], { clientY: 25, pointerId: 1 });
    await fireEvent.pointerUp(faders[0], { pointerId: 1 });
    await waitFor(() => expect(Number(faders[0].getAttribute("aria-valuenow"))).toBeCloseTo(0.75, 1));
    await fireEvent.keyDown(faders[0], { key: "ArrowDown" });
    await fireEvent.keyDown(faders[0], { key: "Home" });
    await waitFor(() => expect(faders[0].getAttribute("aria-valuenow")).toBe("0"));
  });

  it("blocks without a drawing show the dials as usual", async () => {
    await open(`${A}ir`);
    await screen.findByTestId("block-title");
    expect(screen.queryByTestId("faceplate")).toBeNull();
  });
});
