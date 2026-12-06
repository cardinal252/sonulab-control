// The MIDI map and Live-knob panels: Development features on/off, editing locked, and trees that lack a section.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import MidiMap from "./components/MidiMap.svelte";
import KnobAssign from "./components/KnobAssign.svelte";
import { store } from "./lib/store.svelte";

const load = async (nodes: unknown[] = fx.nodes) => {
  await store.disconnect();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ...fx, nodes }))));
  await store.connect("sim");
};
afterEach(async () => { cleanup(); await store.disconnect(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });
beforeEach(() => { localStorage.clear(); });

describe("MidiMap", () => {
  it("shows read-only CC numbers without Development features, and editable ones with them", async () => {
    await load();
    store.setEditing(true);
    store.setDevMode(false);
    render(MidiMap);
    expect(screen.getAllByTestId("midi-cc").length).toBeGreaterThan(5);
    expect(screen.queryAllByTestId("midi-cc-input")).toHaveLength(0);
    expect(screen.getAllByTestId("midi-pc").length).toBeGreaterThan(0);
    store.setDevMode(true);
    await waitFor(() => expect(screen.getAllByTestId("midi-cc-input").length).toBeGreaterThan(5));
    const input = screen.getAllByTestId("midi-cc-input")[0] as HTMLInputElement;
    expect(input.disabled).toBe(false);
    await fireEvent.change(input, { target: { value: "55" } });
    await waitFor(() => expect(Number(input.value)).toBe(55));
    store.setEditing(false);
    await waitFor(() => expect((screen.getAllByTestId("midi-cc-input")[0] as HTMLInputElement).disabled).toBe(true));
  });
  it("leaves out a section the pedal does not report, and renders nothing for an empty tree", async () => {
    await load((fx.nodes as { meta?: { src?: string } }[]).filter((n) => n.meta?.src !== "midicc"));
    const { unmount } = render(MidiMap);
    expect(screen.queryAllByTestId("midi-cc")).toHaveLength(0);
    unmount();
    await store.disconnect();
    render(MidiMap);
    expect(screen.queryByTestId("midi-map")).toBeNull();
  });
});

describe("KnobAssign", () => {
  it("is read-only until Development features and editing are on, then assigns and resets a knob", async () => {
    await load();
    store.setDevMode(false);
    render(KnobAssign);
    const sels = () => screen.getAllByTestId("knob-select") as HTMLSelectElement[];
    expect(sels()).toHaveLength(4);
    expect(sels().every((s) => s.disabled)).toBe(true);
    expect(screen.getByTestId("knob-note").textContent).toMatch(/Read-only/);
    store.setDevMode(true);
    store.setEditing(true);
    await waitFor(() => expect(sels()[0].disabled).toBe(false));
    expect(screen.getByTestId("knob-note").textContent).toMatch(/Development/);
    await fireEvent.change(sels()[0], { target: { value: sels()[0].options[2].value } });
    await waitFor(() => expect(sels()[0].value).toBe(sels()[0].options[2].value));
    await fireEvent.change(sels()[0], { target: { value: "" } });
    await waitFor(() => expect(sels()[0].value).toBe(""));
  });
  it("renders nothing when no pedal is connected", async () => {
    await store.disconnect();
    render(KnobAssign);
    expect(screen.queryByTestId("knob-assign")).toBeNull();
  });
});
