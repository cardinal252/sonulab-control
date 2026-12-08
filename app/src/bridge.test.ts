// The MIDI bridge panel (Settings): browser notice, port list, rules editing, learn, start and stop.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import MidiBridge from "./components/MidiBridge.svelte";
import * as api from "./lib/api";
import { store } from "./lib/store.svelte";

const setTauri = (on: boolean) => {
  if (on) (window as any).__TAURI_INTERNALS__ = {};
  else delete (window as any).__TAURI_INTERNALS__;
};

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.bridgeRules = [];
  store.bridgeOff = [];
  store.bridgeError = "";
  store.bridgeSeen = null;
});
afterEach(async () => {
  cleanup();
  setTauri(false);
  await store.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("in the browser", () => {
  it("says it only works in the desktop and iPad apps", () => {
    render(MidiBridge);
    expect(screen.getByTestId("midi-bridge").textContent).toMatch(/Only in the desktop and iPad apps/);
    expect(screen.queryByTestId("bridge-port")).toBeNull();
  });
});

describe("in the desktop app", () => {
  beforeEach(() => setTauri(true));

  it("lists every port ticked, lets one be switched off, and needs at least one ticked to start", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["IAC Bus 1", "USB MIDI", "USB MIDI"]);
    render(MidiBridge);
    await waitFor(() => expect(screen.getAllByTestId("bridge-port")).toHaveLength(3));
    const boxes = screen.getAllByTestId("bridge-port") as HTMLInputElement[];
    expect(boxes.every((b) => b.checked)).toBe(true);
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(false);
    await fireEvent.click(boxes[0]);
    expect(store.bridgeOff).toEqual(["IAC Bus 1"]);
    await fireEvent.click(boxes[1]); // same name as the third: both go off together
    expect(store.bridgeOff).toEqual(["IAC Bus 1", "USB MIDI"]);
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(boxes[0]);
    expect(store.bridgeOff).toEqual(["USB MIDI"]);
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the ports already switched off, and says so when none is found", async () => {
    store.bridgeOff = ["Mine"];
    const ports = vi.spyOn(api, "bridgePorts").mockResolvedValue([]);
    render(MidiBridge);
    await waitFor(() => expect(ports).toHaveBeenCalled());
    expect(store.bridgeOff).toEqual(["Mine"]);
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("No MIDI input found")).toBeTruthy();
  });

  it("shows why the port scan failed, with an Error or a plain value, and Rescan retries", async () => {
    const ports = vi.spyOn(api, "bridgePorts").mockRejectedValueOnce(new Error("no CoreMIDI")).mockRejectedValueOnce("odd").mockResolvedValueOnce(["P"]);
    render(MidiBridge);
    expect((await screen.findByTestId("bridge-error")).textContent).toBe("no CoreMIDI");
    await fireEvent.click(screen.getByTestId("bridge-rescan"));
    await waitFor(() => expect(screen.getByTestId("bridge-error").textContent).toBe("odd"));
    await fireEvent.click(screen.getByTestId("bridge-rescan"));
    await waitFor(() => expect(screen.queryByTestId("bridge-error")).toBeNull());
    expect(ports).toHaveBeenCalledTimes(3);
  });

  it("adds, edits and removes rules, saving each change", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["P"]);
    render(MidiBridge);
    await fireEvent.click(screen.getByTestId("bridge-add"));
    expect(store.bridgeRules).toEqual([{ channel: null, cc: 1, target: "", min: 0, max: 100 }]);
    const row = screen.getByTestId("bridge-rule");
    const ch = row.querySelector('input[aria-label="Channel (empty for any)"]') as HTMLInputElement;
    await fireEvent.change(ch, { target: { value: "5" } });
    expect(store.bridgeRules[0].channel).toBe(5);
    await fireEvent.change(ch, { target: { value: "" } });
    expect(store.bridgeRules[0].channel).toBeNull();
    await fireEvent.change(screen.getByTestId("bridge-cc"), { target: { value: "74" } });
    expect(store.bridgeRules[0].cc).toBe(74);
    const targets = screen.getByTestId("bridge-target") as HTMLSelectElement;
    const path = Array.from(targets.options).find((o) => o.value)!.value;
    await fireEvent.change(targets, { target: { value: path } });
    expect(store.bridgeRules[0].target).toBe(path);
    await fireEvent.change(row.querySelector('input[aria-label="Minimum percent"]')!, { target: { value: "10" } });
    await fireEvent.change(row.querySelector('input[aria-label="Maximum percent"]')!, { target: { value: "90" } });
    expect(store.bridgeRules[0]).toMatchObject({ min: 10, max: 90 });
    expect(JSON.parse(localStorage.getItem("stomp.bridge")!).rules[0]).toMatchObject({ cc: 74, min: 10, max: 90 });
    await fireEvent.click(screen.getByLabelText("Remove rule"));
    expect(store.bridgeRules).toEqual([]);
  });

  it("lets a rule listen for a note, a 14-bit controller, pitch bend or pressure", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["P"]);
    render(MidiBridge);
    await fireEvent.click(screen.getByTestId("bridge-add"));
    const kind = screen.getByTestId("bridge-kind") as HTMLSelectElement;
    expect(kind.value).toBe("cc");
    await fireEvent.change(screen.getByTestId("bridge-cc"), { target: { value: "74" } });
    await fireEvent.change(kind, { target: { value: "note" } });
    expect(store.bridgeRules[0]).toMatchObject({ kind: "note", cc: 74 });
    expect(screen.getByLabelText("Number")).toBeTruthy();
    // a 14-bit controller only has 0 to 31, so a bigger number is put back in range
    await fireEvent.change(kind, { target: { value: "cc14" } });
    expect(store.bridgeRules[0]).toMatchObject({ kind: "cc14", cc: 1 });
    // pitch bend and pressure have no number; Learn only fills in control changes
    await fireEvent.change(kind, { target: { value: "pitchbend" } });
    expect(screen.queryByTestId("bridge-cc")).toBeNull();
    expect((screen.getByTestId("bridge-learn") as HTMLButtonElement).disabled).toBe(true);
    // back to a control change: no kind is stored, as before
    await fireEvent.change(kind, { target: { value: "cc" } });
    expect("kind" in store.bridgeRules[0] && store.bridgeRules[0].kind !== undefined).toBe(false);
    expect(screen.getByTestId("bridge-cc")).toBeTruthy();
  });

  it("names a stored target that is no longer offered by its path", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["P"]);
    store.bridgeRules = [{ channel: 2, cc: 7, target: "root\\app\\gone\\x", min: 0, max: 100 }];
    render(MidiBridge);
    const sel = screen.getByTestId("bridge-target") as HTMLSelectElement;
    expect(Array.from(sel.options).some((o) => o.value === "root\\app\\gone\\x" && o.textContent === "root\\app\\gone\\x")).toBe(true);
  });

  it("starts, shows the last message, learns a CC, and stops", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["P"]);
    let on!: Parameters<typeof api.bridgeStart>[2];
    const off = vi.fn();
    vi.spyOn(api, "bridgeStart").mockImplementation(async (_p, _r, h) => { on = h; return off; });
    const stop = vi.spyOn(api, "bridgeStop").mockResolvedValue();
    vi.spyOn(api, "bridgeSetRules").mockResolvedValue();
    store.bridgeRules = [{ channel: null, cc: 1, target: "", min: 0, max: 100 }];
    render(MidiBridge);
    await waitFor(() => expect(screen.getByTestId("bridge-port")).toBeTruthy());
    expect((screen.getByTestId("bridge-learn") as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByTestId("bridge-toggle"));
    await waitFor(() => expect(screen.getByTestId("bridge-toggle").textContent).toBe("Stop"));
    expect((screen.getByTestId("bridge-port") as HTMLInputElement).disabled).toBe(true);
    await fireEvent.click(screen.getByTestId("bridge-learn"));
    expect(screen.getByTestId("bridge-learn").textContent).toBe("Listening…");
    on.seen({ channel: 4, cc: 21, value: 99 });
    await waitFor(() => expect(screen.getByTestId("bridge-seen").textContent).toBe("Last: ch 4 CC 21 = 99"));
    expect(store.bridgeRules[0]).toMatchObject({ channel: 4, cc: 21 });
    expect(screen.getByTestId("bridge-learn").textContent).toBe("Learn");
    await fireEvent.click(screen.getByTestId("bridge-learn"));
    await fireEvent.click(screen.getByTestId("bridge-learn")); // pressing again cancels
    expect(store.bridgeLearn).toBeNull();
    await fireEvent.click(screen.getByTestId("bridge-toggle"));
    await waitFor(() => expect(stop).toHaveBeenCalled());
    expect(off).toHaveBeenCalled();
    expect(screen.getByTestId("bridge-toggle").textContent).toBe("Start");
  });

  it("shows an error from the bridge and disables Start with no port", async () => {
    vi.spyOn(api, "bridgePorts").mockResolvedValue([]);
    store.bridgeError = "port vanished";
    render(MidiBridge);
    expect(screen.getByTestId("bridge-error").textContent).toBe("port vanished");
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows no target label list before the pedal is connected", async () => {
    await store.disconnect();
    vi.spyOn(api, "bridgePorts").mockResolvedValue(["P"]);
    store.bridgeRules = [{ channel: null, cc: 1, target: "", min: 0, max: 100 }];
    render(MidiBridge);
    expect((screen.getByTestId("bridge-target") as HTMLSelectElement).options).toHaveLength(1);
    expect((screen.getByTestId("bridge-toggle") as HTMLButtonElement).disabled).toBe(true);
  });
});
