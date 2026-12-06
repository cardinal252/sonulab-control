// Faceplate, MasterCluster and WriteError rendered directly with hand-made faces and a hand-edited tree.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import Faceplate from "./components/Faceplate.svelte";
import MasterCluster from "./components/MasterCluster.svelte";
import WriteError from "./components/WriteError.svelte";
import { faceFor, type Face } from "./lib/faceplates";
import { store } from "./lib/store.svelte";

const A = "root\\app\\";
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.editing = true;
});
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); });

const amp = (family: Face["family"]): Face => ({ kind: "amp", family, cat: "amp", title: "Amp", tag: "AMP", knobs: [{ path: `${A}amp\\gain`, legend: "GAIN" }, { path: `${A}amp\\nope`, legend: "GONE" }] });

describe("Faceplate", () => {
  it.each([
    ["british", "Britannia", "HIGH TREBLE"],
    ["cali", "SOL DORADO", "INPUT"],
    ["american", "Fairmount", "INPUT 2"],
  ] as const)("draws the %s amp with its own branding and jacks, skipping a control the pedal lacks", (fam, brand, jack) => {
    render(Faceplate, { face: amp(fam), power: `${A}amp`, on: true });
    const plate = screen.getByTestId("faceplate");
    expect(plate.getAttribute("data-face")).toBe(fam);
    expect(plate.textContent).toContain(brand);
    expect(plate.textContent).toContain(jack);
    expect(screen.getAllByTestId("face-knob")).toHaveLength(1);
    expect(plate.querySelector(".gem.lit")).toBeTruthy();
  });

  it("an amp with no family is drawn as the British one; power off or unknown leaves the lamp dark", () => {
    render(Faceplate, { face: amp(undefined), power: null, on: null });
    expect(screen.getByTestId("faceplate").getAttribute("data-face")).toBe("british");
    expect(document.querySelector(".gem.lit")).toBeNull();
  });

  it("a pedal's footswitch toggles on/off while editing, and is disabled with editing off or no power node", async () => {
    const face = faceFor(store.tree!, `${A}comp`, "Compressor")!;
    const set = vi.spyOn(store, "setValue").mockResolvedValue(undefined as never);
    const { rerender } = render(Faceplate, { face, power: `${A}comp`, on: true });
    await fireEvent.click(screen.getByTestId("footswitch"));
    expect(set).toHaveBeenLastCalledWith(`${A}comp\\on_off`, "OFF");
    await rerender({ face, power: `${A}comp`, on: false });
    await fireEvent.click(screen.getByTestId("footswitch"));
    expect(set).toHaveBeenLastCalledWith(`${A}comp\\on_off`, "ON");
    await rerender({ face, power: null, on: null });
    expect((screen.getByTestId("footswitch") as HTMLButtonElement).disabled).toBe(true);
    store.editing = false;
    await rerender({ face, power: `${A}comp`, on: true });
    expect((screen.getByTestId("footswitch") as HTMLButtonElement).disabled).toBe(true);
  });

  it("the toggle asks for editing first when it is called with editing off (guarded in the store)", async () => {
    const face = faceFor(store.tree!, `${A}comp`, "Compressor")!;
    const set = vi.spyOn(store, "setValue").mockResolvedValue(undefined as never);
    render(Faceplate, { face, power: `${A}comp`, on: true });
    const btn = screen.getByTestId("footswitch") as HTMLButtonElement;
    store.editing = false;
    btn.disabled = false; // force a click through
    vi.spyOn(store, "requireEditing").mockReturnValue(false);
    await fireEvent.click(btn);
    expect(set).not.toHaveBeenCalled();
  });

  it("an odd number of pedal knobs leaves the last one alone on its row; a big knob and a missing treadle are handled", () => {
    const src = ["comp", "drive", "mod", "delay", "reverb", "gate"].map((k) => faceFor(store.tree!, `${A}${k}`, k)).find((f) => f && f.knobs.length >= 3)!;
    const three: Face = { ...src, knobs: src.knobs.slice(0, 3) };
    const { unmount } = render(Faceplate, { face: three, power: `${A}drive`, on: false });
    expect(document.querySelectorAll(".cell")).toHaveLength(3);
    expect(document.querySelectorAll(".cell.lone")).toHaveLength(1);
    unmount();
    const big: Face = { kind: "pedal", cat: "pitch", title: "Capo", tag: "PITCH", big: true, knobs: [{ path: `${A}drive\\gain`, legend: "SEMITONES" }] };
    const b = render(Faceplate, { face: big, power: null, on: null });
    expect(document.querySelector(".grid.one")).toBeTruthy();
    b.unmount();
    const wah: Face = { kind: "wah", cat: "expr", title: "Wah", tag: "PEDAL", knobs: [], treadle: `${A}nope\\pos` };
    render(Faceplate, { face: wah, power: null, on: null });
    expect(screen.queryByTestId("face-treadle")).toBeNull();
    expect(screen.getByTestId("footswitch")).toBeTruthy(); // no treadle node: the footswitch is shown
  });

  it("a graphic EQ draws its faders and an optional level knob", () => {
    const eq = faceFor(store.tree!, `${A}eq`, "EQ")!;
    const { unmount } = render(Faceplate, { face: eq, power: `${A}eq`, on: true });
    expect(screen.getAllByTestId("face-fader").length).toBeGreaterThan(1);
    expect(document.querySelector(".lvl")).toBeTruthy();
    unmount();
    render(Faceplate, { face: { ...eq, level: `${A}eq\\missing` }, power: `${A}eq`, on: false });
    expect(document.querySelector(".lvl")).toBeNull();
  });
});

describe("MasterCluster", () => {
  it("shows volume and tempo, and Tap forwards to the store", async () => {
    const tap = vi.spyOn(store, "tapTempo").mockImplementation(() => {});
    render(MasterCluster);
    expect(screen.getByTestId("master-tempo").textContent).toMatch(/^\d+\.\d$/);
    await fireEvent.click(screen.getByTestId("tap"));
    expect(tap).toHaveBeenCalled();
  });

  it("shows only the tag after disconnect", async () => {
    await store.disconnect();
    render(MasterCluster);
    expect(screen.getByTestId("master").textContent).toMatch(/^MASTER\s*$/);
  });

  it("without a tempo node only the volume shows; without a volume node only the tempo", () => {
    const t = store.tree!;
    const get = t.get.bind(t);
    const spy = vi.spyOn(t, "get");
    spy.mockImplementation((p: string) => (p.endsWith("tempo_bpm") ? undefined : get(p)));
    const a = render(MasterCluster);
    expect(screen.queryByTestId("tap")).toBeNull();
    expect(screen.getByText("Volume")).toBeTruthy();
    a.unmount();
    spy.mockImplementation((p: string) => (p.endsWith("output\\vol") ? undefined : get(p)));
    render(MasterCluster);
    expect(screen.queryByText("Volume")).toBeNull();
    expect(screen.getByTestId("tap")).toBeTruthy();
  });
});

describe("WriteError", () => {
  it("shows a write error and a notice, each dismissible, and nothing when there are none", async () => {
    render(WriteError);
    expect(screen.queryByTestId("write-error")).toBeNull();
    expect(screen.queryByTestId("notice")).toBeNull();
    store.writeError = "bad value";
    store.notice = "Saved";
    await waitFor(() => expect(screen.getByTestId("write-error").textContent).toContain("Write failed: bad value"));
    await fireEvent.click(screen.getByLabelText("Dismiss error"));
    await fireEvent.click(screen.getByLabelText("Dismiss message"));
    await waitFor(() => expect(screen.queryByTestId("write-error")).toBeNull());
    expect(screen.queryByTestId("notice")).toBeNull();
  });
});
