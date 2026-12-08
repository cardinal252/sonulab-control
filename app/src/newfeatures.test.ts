// Remaining paths of the newer features: MIDI test messages, knob assignment, the name/delete dialogs'
// keyboard handling, write-error reporting and the Wi-Fi card polling. Uses the in-memory demo device.
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import WifiCard from "./components/WifiCard.svelte";
import * as api from "./lib/api";
import { store } from "./lib/store.svelte";

// WifiCard waits 1.5 s between status reads: run those at once, leave every other timer (waitFor's) alone.
function skipPolling() {
  const real = globalThis.setTimeout;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((f: () => void, ms?: number) => (ms === 1500 ? (f(), 0) : real(f, ms))) as never);
}
const PRESET = "root\\app\\preset";
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
});
afterEach(async () => {
  cleanup();
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("api.sendMidi on the demo device", () => {
  const val = (p: string) => store.tree!.get(p)!.value;
  it("moves to the next / previous preset on the CCs mapped to them, wrapping round", async () => {
    const start = val(PRESET);
    const up = await api.sendMidi("cc", 1, 21, 127);
    expect(up.note).toMatch(/switched to preset/);
    expect(up.changes.length).toBeGreaterThan(0);
    const back = await api.sendMidi("cc", 1, 22, 127);
    expect(back.note).toMatch(/switched to preset/);
    expect(val(PRESET)).toBe(start);
  });
  it("sets a float from the CC value and says so", async () => {
    const r = await api.sendMidi("cc", 1, 20, 127);
    expect(r.note).toMatch(/^set root\\app\\output\\vol to /);
    expect(r.changes).toHaveLength(1);
  });
  it("treats value >= 64 as ON for switches", async () => {
    expect((await api.sendMidi("cc", 1, 1, 0)).note).toMatch(/OFF$/);
    expect((await api.sendMidi("cc", 1, 1, 100)).note).toMatch(/ON$/);
  });
  it("ignores unmapped CCs, targets it cannot set, wrong channels and bad numbers", async () => {
    expect((await api.sendMidi("cc", 1, 99, 1)).note).toMatch(/no control is mapped to CC 99/);
    const odd = structuredClone(fx) as typeof fx; // a CC pointed at an enum that is not ON/OFF
    odd.nodes.find((n) => n.path === "root\\_cc1")!.meta.ref = PRESET;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(odd))));
    await api.connect("sim");
    expect((await api.sendMidi("cc", 1, 1, 1)).note).toMatch(/cannot set/);
    expect((await api.sendMidi("cc", 5, 20, 1)).note).toMatch(/listens on channel 1/);
    expect((await api.sendMidi("pc", 1, 99)).note).toMatch(/no preset answers to PC 99/);
    await expect(api.sendMidi("cc", 0, 1, 1)).rejects.toThrow(/channel/);
    await expect(api.sendMidi("cc", 1, 200, 1)).rejects.toThrow(/0 to 127/);
  });
});

describe("store write errors for the newer actions", () => {
  it("reports Error and non-Error failures from store, delete, assign, swap and MIDI", async () => {
    vi.spyOn(api, "deletePreset").mockRejectedValueOnce(new Error("d1")).mockRejectedValueOnce("d2");
    const names = (store.tree!.get("root\\presets")!.value as string[]);
    const slot = names.findIndex(Boolean);
    for (const want of ["d1", "d2"]) {
      store.writeError = "";
      store.beginDelete(slot);
      await store.confirmDelete();
      expect(store.writeError).toBe(want);
    }
    vi.spyOn(api, "assignKnob").mockRejectedValueOnce(new Error("k1")).mockRejectedValueOnce("k2");
    for (const want of ["k1", "k2"]) { store.writeError = ""; await store.assignKnob(1, ""); expect(store.writeError).toBe(want); }
    vi.spyOn(api, "swapPresets").mockRejectedValueOnce(new Error("s1")).mockRejectedValueOnce("s2");
    for (const want of ["s1", "s2"]) { store.writeError = ""; store.dirty = false; await store.swapPreset(0, 1); expect(store.writeError).toBe(want); }
    vi.spyOn(api, "sendMidi").mockRejectedValueOnce(new Error("m1")).mockRejectedValueOnce("m2");
    for (const want of ["m1", "m2"]) { store.writeError = ""; await store.sendMidi("pc", 1, 1); expect(store.writeError).toBe(want); }
    const emptySlot = names.findIndex((n) => !n);
    vi.spyOn(api, "storePreset").mockRejectedValueOnce("x");
    store.beginStore(emptySlot);
    expect(await store.confirmStore("Fresh")).toBe(false);
    expect(store.writeError).toBe("x");
  });
  it("splitGroup needs editing and a connection", async () => {
    store.setEditing(false);
    expect(await store.splitGroup([0, 1])).toBe(false);
  });
  it("keeps the MIDI log to the 20 newest messages and marks the preset edited by a CC", async () => {
    store.dirty = false;
    for (let i = 0; i < 22; i++) await store.sendMidi("cc", 1, 1, i % 2 ? 0 : 100);
    expect(store.midiLog).toHaveLength(20);
    expect(store.dirty).toBe(true);
    await store.sendMidi("cc", 1, 21, 127); // switching preset clears the edited flag
    expect(store.dirty).toBe(false);
  });
});

describe("guards of the newer actions", () => {
  it("api.joinWifi / swapPresets / deletePreset / assignKnob validate their input on the demo device", async () => {
    await expect(api.joinWifi("", "")).rejects.toThrow(/1 to 32/);
    await expect(api.joinWifi("x".repeat(33), "")).rejects.toThrow(/1 to 32/);
    await expect(api.joinWifi("Home", "short")).rejects.toThrow(/8 to 63/);
    await expect(api.joinWifi("Home", "x".repeat(64))).rejects.toThrow(/8 to 63/);
    expect(await api.joinWifi("Home", "")).toBe("CONNECTED"); // an open network
    expect(await api.wifiState()).toBe("CONNECTED");
    await expect(api.swapPresets(-1, 0)).rejects.toThrow(/out of range/);
    await expect(api.swapPresets(0, 999)).rejects.toThrow(/out of range/);
    const list = store.tree!.get("root\\presets")!.value as string[];
    const empty = list.findIndex((n) => !n);
    await expect(api.deletePreset(empty)).rejects.toThrow(/already empty/);
    await expect(api.assignKnob("root\\nope", "")).rejects.toThrow(/not a controller/);
    await expect(api.assignKnob("root\\_cc1", PRESET)).rejects.toThrow(/not a controller|cannot be assigned/);
  });
  it("beginStore / beginDelete / assignKnob / swapPreset ignore bad targets and respect editing, the hardware gate and the last preset", async () => {
    const list = () => store.tree!.get("root\\presets")!.value as string[];
    store.beginStore(list().findIndex(Boolean)); // not an empty slot
    expect(store.nameDialog).toBeNull();
    store.beginDelete(list().findIndex((n) => !n)); // an empty slot
    expect(store.deleteDialog).toBeNull();
    await store.swapPreset(2, 2); // same slot: nothing
    await store.assignKnob(9, ""); // no such knob
    expect(store.writeError).toBe("");
    const keep = list().findIndex(Boolean);
    store.tree!.apply([{ path: "root\\presets", value: list().map((n, i) => (i === keep ? n : "")) }]);
    store.beginDelete(keep);
    expect(store.notice).toMatch(/last preset/);
    expect(store.deleteDialog).toBeNull();
    // on a pedal the unconfirmed ones (knob assignment, MIDI send) are refused with the gate's notice; delete and move are confirmed
    for (const act of [() => store.assignKnob(1, ""), () => store.sendMidi("pc", 1, 1)]) {
      store.source = "usb"; store.notice = "";
      await act();
      expect(store.notice).not.toBe("");
    }
    store.source = "sim";
    // with editing off every one of them asks to unlock first
    store.setEditing(false);
    store.notice = "";
    store.beginStore(0); store.beginDelete(keep);
    await store.swapPreset(0, 1); await store.assignKnob(1, ""); await store.sendMidi("pc", 1, 1);
    expect(store.nameDialog).toBeNull();
    expect(store.deleteDialog).toBeNull();
  });
  it("uniquePresetName numbers the copies and keeps within 32 characters", () => {
    const base = "x".repeat(40);
    expect(store.uniquePresetName(base).length).toBeLessThanOrEqual(32);
    const first = store.uniquePresetName("Brit Lead");
    expect(first).toBe("Brit Lead copy");
    store.tree!.apply([{ path: "root\\presets", value: [first, ...(store.tree!.get("root\\presets")!.value as string[]).slice(1)] }]);
    expect(store.uniquePresetName("Brit Lead")).toBe("Brit Lead copy 2");
  });
});

describe("name and delete dialogs", () => {
  async function open() {
    render(App); // already connected in beforeEach
    await screen.findByTestId("chain");
    await tick();
  }
  it("name dialog: Enter stores, Enter with a blank name does nothing, Escape cancels", async () => {
    await open();
    const empty = (store.tree!.get("root\\presets")!.value as string[]).findIndex((n) => !n);
    store.beginStore(empty);
    const input = (await screen.findByTestId("name-input")) as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "   " } });
    await fireEvent.keyDown(screen.getByTestId("name-scrim"), { key: "Enter" });
    expect(store.nameDialog).not.toBeNull();
    await fireEvent.keyDown(screen.getByTestId("name-scrim"), { key: "Escape" });
    expect(store.nameDialog).toBeNull();
    store.beginStore(empty);
    const again = (await screen.findByTestId("name-input")) as HTMLInputElement;
    await fireEvent.input(again, { target: { value: "From keyboard" } });
    await fireEvent.keyDown(screen.getByTestId("name-scrim"), { key: "Enter" });
    await waitFor(() => expect(store.nameDialog).toBeNull());
    expect((store.tree!.get("root\\presets")!.value as string[]).includes("From keyboard")).toBe(true);
  });
  it("delete dialog: Escape cancels, Tab and Shift+Tab stay inside, focus starts on Cancel", async () => {
    await open();
    const slot = (store.tree!.get("root\\presets")!.value as string[]).findIndex(Boolean);
    store.beginDelete(slot);
    const scrim = await screen.findByTestId("delete-scrim");
    const cancel = screen.getByTestId("delete-cancel");
    const confirm = screen.getByTestId("delete-confirm");
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    await fireEvent.keyDown(scrim, { key: "Tab" });
    expect(document.activeElement).toBe(confirm); // wraps round the two buttons
    await fireEvent.keyDown(scrim, { key: "Tab" });
    expect(document.activeElement).toBe(cancel);
    await fireEvent.keyDown(scrim, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    await fireEvent.keyDown(scrim, { key: "a" }); // other keys are left alone
    expect(store.deleteDialog).not.toBeNull();
    await fireEvent.keyDown(scrim, { key: "Escape" });
    expect(store.deleteDialog).toBeNull();
  });
});

describe("WifiCard", () => {
  async function setup() {
    vi.spyOn(store, "requireEditing").mockReturnValue(true);
    skipPolling();
    render(WifiCard);
    await fireEvent.input(screen.getByTestId("wifi-ssid"), { target: { value: "Home" } });
    await fireEvent.input(screen.getByTestId("wifi-password"), { target: { value: "secret" } });
  }
  const join = () => fireEvent.click(screen.getByTestId("wifi-join"));
  it("shows the network the pedal already has, and keeps what the user types over it", async () => {
    vi.spyOn(api, "wifiState").mockResolvedValue("CONNECTED");
    vi.spyOn(api, "wifiNetwork").mockResolvedValue("Studio");
    render(WifiCard);
    await waitFor(() => expect((screen.getByTestId("wifi-ssid") as HTMLInputElement).value).toBe("Studio"));
  });
  it("joins, polls until connected, and never keeps the password", async () => {
    vi.spyOn(api, "wifiState").mockResolvedValueOnce("DISCONNECTED").mockResolvedValueOnce("CONNECTED");
    vi.spyOn(api, "joinWifi").mockResolvedValue("CONNECTING");
    await setup();
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-result").textContent).toMatch(/Joined “Home”/));
    expect((screen.getByTestId("wifi-password") as HTMLInputElement).value).toBe("");
  });
  it("says so when the pedal never connects, and reports a refused join", async () => {
    vi.spyOn(api, "wifiState").mockResolvedValue("DISCONNECTED");
    vi.spyOn(api, "joinWifi").mockResolvedValueOnce("CONNECTING").mockRejectedValueOnce(new Error("refused")).mockRejectedValueOnce("odd");
    await setup();
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-result").textContent).toMatch(/Check the name and password/));
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-error").textContent).toBe("refused"));
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-error").textContent).toBe("odd"));
  });
  it("keeps polling when a status read fails, and reports an immediate CONNECTED", async () => {
    vi.spyOn(api, "wifiState").mockResolvedValueOnce("DISCONNECTED").mockRejectedValue(new Error("x"));
    vi.spyOn(api, "joinWifi").mockResolvedValueOnce("CONNECTING").mockResolvedValueOnce("CONNECTED");
    await setup();
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-result").textContent).toMatch(/Sent, but the pedal reports/));
    await join();
    await waitFor(() => expect(screen.getByTestId("wifi-result").textContent).toMatch(/Joined “Home”/));
    expect(screen.getByTestId("wifi-status").textContent).toBe("Connected");
  });
});
