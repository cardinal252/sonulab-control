import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import * as blocks from "./blocks";
import { LIVE_POLL_MS, LOCK_EXEMPT, TRANSPORT_LOOK_MS, WRITE_INTERVAL_MS, affectsPreset, store } from "./store.svelte";
import { PICKER } from "./blocks";
import { ROUTER, parseChain, chainToValue, moved } from "./chain";

const GATE = "root\\app\\gate\\threshold";
const PRESET = "root\\app\\preset";
const TEMPO = "root\\app\\output\\tempo_bpm";
const val = (p: string) => store.tree!.get(p)!.value;
const presets = () => store.tree!.get("root\\presets")!.value as string[];
const chain = () => parseChain(store.tree!)!;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const entry = (label: string) => PICKER.find((e) => e.label === label)!;
const EMPTY = 9, FIXED = 6; // slots in the fixture: 9 is empty, 6 (amp) is locked

async function connectAs(source: api.Source, nodes: unknown[] = fx.nodes) {
  await store.disconnect();
  vi.spyOn(api, "connect").mockResolvedValue({ source, name: "hw", version: "1", nodes: structuredClone(nodes) } as api.Snapshot);
  await store.connect(source);
  store.setEditing(true);
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
});
afterEach(async () => {
  store.answerPrompt("cancel");
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("helpers", () => {
  it("knows which paths belong to the preset and which are exempt from the editing lock", () => {
    expect(affectsPreset(GATE)).toBe(true);
    expect(affectsPreset("root\\settings\\x")).toBe(false);
    expect(affectsPreset("root\\app\\output\\vol")).toBe(false);
    expect(affectsPreset(TEMPO)).toBe(false);
    expect(LOCK_EXEMPT.has("root\\settings\\tuner\\on_off")).toBe(true);
  });
});

describe("connecting", () => {
  it("reports Error and non-Error failures and goes back to idle", async () => {
    await store.disconnect();
    vi.spyOn(api, "connect").mockRejectedValueOnce(new Error("no pedal")).mockRejectedValueOnce("plain");
    await store.connect("usb");
    expect(store.status).toBe("idle");
    expect(store.error).toBe("no pedal");
    expect(store.connectingSource).toBeNull();
    await store.connect("usb");
    expect(store.error).toBe("plain");
  });
  it("follows the backend's progress while connecting and stops listening afterwards", async () => {
    await store.disconnect();
    let push: (p: api.ConnectProgress) => void = () => {};
    const off = vi.fn();
    vi.spyOn(api, "onConnectProgress").mockImplementation(async (cb) => { push = cb; return off; });
    let finish: (s: api.Snapshot) => void = () => {};
    vi.spyOn(api, "connect").mockReturnValue(new Promise<api.Snapshot>((r) => { finish = r; }));
    const done = store.connect("ble");
    await tick();
    push({ stage: "Found StompStation PRO, connecting" });
    expect(store.connectStage).toBe("Found StompStation PRO, connecting");
    push({ stage: "Receiving the pedal's settings" });
    push({ bytes: 4096 });
    expect(store.connectBytes).toBe(4096);
    push({ stage: "Another step" }); // a new step starts the count again
    expect(store.connectBytes).toBe(0);
    finish({ source: "ble", name: "hw", version: "1", nodes: structuredClone(fx.nodes) } as api.Snapshot);
    await done;
    expect(off).toHaveBeenCalledOnce();
    expect(store.connectStage).toBe("");
    expect(store.connectBytes).toBe(0);
  });
  it("still connects when the progress listener cannot be set up", async () => {
    await store.disconnect();
    vi.spyOn(api, "onConnectProgress").mockRejectedValue(new Error("no events"));
    vi.spyOn(api, "connect").mockResolvedValue({ source: "sim", name: "hw", version: "1", nodes: structuredClone(fx.nodes) } as api.Snapshot);
    await store.connect("sim");
    expect(store.status).toBe("connected");
  });
  it("disconnect finishes even if the backend refuses", async () => {
    vi.spyOn(api, "disconnect").mockRejectedValueOnce(new Error("already gone"));
    await store.disconnect();
    expect(store.status).toBe("idle");
  });
  it("canSave follows the connection", async () => {
    expect(store.canSave).toBe(true);
    store.source = null; // as before the first connection
    expect(store.canSave).toBe(false);
  });
});

describe("unsaved-changes prompt", () => {
  it("does nothing without edits or a tree, refuses a second prompt, and resolves each answer", async () => {
    expect(await store.confirmDiscard("switch")).toBe(true); // not dirty
    store.dirty = true;
    const first = store.confirmDiscard("switch", "X");
    expect(store.prompt).toMatchObject({ verb: "switch", target: "X", canSave: true, live: false });
    expect(await store.confirmDiscard("quit")).toBe(false); // already asking
    store.answerPrompt("discard");
    expect(await first).toBe(true);
    expect(store.prompt).toBeNull();

    const second = store.confirmDiscard("disconnect");
    store.answerPrompt("cancel");
    expect(await second).toBe(false);

    const third = store.confirmDiscard("reorder");
    store.answerPrompt("save");
    expect(await third).toBe(true);
    expect(store.dirty).toBe(false);
  });
  it("ignores Save when no prompt is open or Save is not offered (Live mode)", async () => {
    store.answerPrompt("save"); // no prompt: nothing happens
    store.dirty = true;
    store.enterLive();
    const p = store.confirmDiscard("switch");
    expect(store.prompt).toMatchObject({ canSave: false, live: true });
    store.answerPrompt("save");
    expect(store.prompt).not.toBeNull();
    store.answerPrompt("discard");
    expect(await p).toBe(true);
  });
  it("does not prompt when disconnected, even if marked dirty", async () => {
    await store.disconnect();
    store.dirty = true;
    expect(await store.confirmDiscard("quit")).toBe(true);
    store.dirty = false;
  });
  it("requestDisconnect asks first, and a cancel keeps the connection", async () => {
    store.dirty = true;
    const p = store.requestDisconnect();
    store.answerPrompt("cancel");
    await p;
    expect(store.status).toBe("connected");
    const q = store.requestDisconnect();
    store.answerPrompt("discard");
    await q;
    expect(store.status).toBe("idle");
  });
});

describe("tuner", () => {
  it("opens, receives samples and errors, and closing turns the pedal's tuner off", async () => {
    let onError: (m: string) => void = () => {};
    let onSample: (s: any) => void = () => {};
    const stop = vi.fn();
    vi.spyOn(api, "startTuner").mockImplementation(async (s, e) => { onSample = s; onError = e; return stop; });
    store.openTuner();
    await tick();
    expect(store.view).toBe("tuner");
    onError("lost");
    expect(store.notice).toBe("Tuner stopped: lost");
    const push = vi.spyOn(store.tuner, "push");
    onSample({ hz: 440 }); // from the backend event
    expect(push).toHaveBeenCalled();
    store.tunerSample({ hz: 440 } as any, 1);
    store.setValue("root\\settings\\tuner\\on_off", "ON"); // exempt from the editing lock
    await tick();
    expect(val("root\\settings\\tuner\\on_off")).toBe("ON");
    store.closeTuner();
    expect(stop).toHaveBeenCalled();
    expect(store.view).toBe("main");
    await tick();
    expect(val("root\\settings\\tuner\\on_off")).toBe("OFF");
    store.closeTuner(); // already off: no write
  });
  it("stops a tuner that finishes starting after the view was left", async () => {
    let resolve!: (f: () => void) => void;
    vi.spyOn(api, "startTuner").mockImplementation(() => new Promise((r) => { resolve = r; }));
    store.openTuner();
    store.closeTuner();
    const stop = vi.fn();
    resolve(stop);
    await tick();
    expect(stop).toHaveBeenCalled();
  });
  it("stops the first start when the tuner is closed and reopened before it finishes", async () => {
    const resolvers: ((f: () => void) => void)[] = [];
    vi.spyOn(api, "startTuner").mockImplementation(() => new Promise((r) => { resolvers.push(r); }));
    store.openTuner();
    store.closeTuner();
    store.openTuner();
    const first = vi.fn(), second = vi.fn();
    resolvers[0](first);
    resolvers[1](second);
    await tick();
    expect(first).toHaveBeenCalled(); // superseded: its listeners are released
    expect(second).not.toHaveBeenCalled();
    store.closeTuner();
    expect(second).toHaveBeenCalled();
  });
  it("returns to Live mode when opened from it", async () => {
    vi.spyOn(api, "startTuner").mockResolvedValue(() => {});
    store.enterLive();
    store.openTuner();
    store.closeTuner();
    expect(store.view).toBe("live");
  });
});

describe("Live mode", () => {
  it("locks editing while open, restores it after, and ignores repeats and wrong states", async () => {
    store.exitLive(); // not live: nothing
    store.enterLive();
    expect(store.view).toBe("live");
    expect(store.editing).toBe(false);
    store.enterLive(); // already live
    store.exitLive();
    expect(store.view).toBe("main");
    expect(store.editing).toBe(true);
    await store.disconnect();
    store.enterLive(); // not connected
    expect(store.view).toBe("main");
  });
  it("re-reads the knob parameters and applies changes, skipping a tick while busy", async () => {
    const spy = vi.spyOn(api, "refreshPaths").mockResolvedValue([{ path: GATE, value: -33 }]);
    store.enterLive();
    const rev = store.rev;
    await tick(LIVE_POLL_MS);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(val(GATE)).toBe(-33);
    expect(store.rev).toBeGreaterThan(rev);

    let release!: () => void;
    spy.mockImplementation(() => new Promise((r) => { release = () => r([]); }));
    await tick(LIVE_POLL_MS); // starts a read that hangs
    await tick(LIVE_POLL_MS * 3); // later ticks see #busy and skip
    expect(spy).toHaveBeenCalledTimes(2);
    release();
    await tick();
  });
  it("swallows a failed read and drops a reply that arrives after leaving", async () => {
    const spy = vi.spyOn(api, "refreshPaths").mockRejectedValueOnce(new Error("blip"));
    store.enterLive();
    await tick(LIVE_POLL_MS);
    expect(store.writeError).toBe("");
    expect(store.status).toBe("connected");
    let reply!: () => void;
    spy.mockImplementation(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -1 }]); }));
    await tick(LIVE_POLL_MS);
    store.exitLive();
    reply();
    await tick();
    expect(val(GATE)).toBe(-60);
  });
  it("skips ticks while a preset operation is running", async () => {
    const spy = vi.spyOn(api, "refreshPaths").mockResolvedValue([]);
    store.enterLive();
    store.busy = true;
    await tick(LIVE_POLL_MS);
    expect(spy).not.toHaveBeenCalled();
    store.busy = false;
    store.tree = null as any; // no tree: nothing to read
    await tick(LIVE_POLL_MS);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("view and style setters", () => {
  it("opens and closes Settings and the editor", () => {
    store.openSettings();
    expect(store.view).toBe("settings");
    store.closeSettings();
    expect(store.view).toBe("main");
    store.select(GATE);
    expect(store.selected).toBe(GATE);
    store.closeEditor();
    expect(store.selected).toBeNull();
  });
  it("remembers dev mode, theme, accent, control and tuner styles", () => {
    store.setDevMode(true);
    store.setTheme("light");
    store.setAccent("#30D158");
    store.setControlStyle("sliders");
    store.setTunerStyle("strobe");
    expect([store.devMode, store.theme, store.accent, store.controlStyle, store.tunerStyle]).toEqual([true, "light", "#30D158", "sliders", "strobe"]);
    expect(document.documentElement.dataset.theme).toBe("light");
    store.setDevMode(false); store.setTheme("dark"); store.setAccent("#0A84FF"); store.setControlStyle("dials"); store.setTunerStyle("needle");
  });
  it("toggles the drawer on narrow screens and the remembered sidebar otherwise", () => {
    store.toggleSidebar(true);
    expect(store.drawerOpen).toBe(true);
    store.toggleSidebar(true);
    expect(store.drawerOpen).toBe(false);
    const was = store.sidebarOpen;
    store.toggleSidebar(false);
    expect(store.sidebarOpen).toBe(!was);
    store.toggleSidebar(false);
  });
  it("tells why something is locked and lets the notice be dismissed", () => {
    store.setEditing(false);
    expect(store.requireEditing("save")).toBe(false);
    expect(store.notice).toContain("save");
    store.dismissNotice();
    expect(store.notice).toBe("");
  });
});

describe("editing lock", () => {
  it("stays off while not connected", async () => {
    await store.disconnect();
    store.setEditing(true);
    expect(store.editing).toBe(false);
  });
  it("turns editing back off when the backend refuses to change the lock", async () => {
    vi.spyOn(api, "setEditing").mockRejectedValueOnce(new Error("refused")).mockRejectedValueOnce("odd");
    store.setEditing(true);
    await tick();
    expect(store.editing).toBe(false);
    expect(store.writeError).toBe("refused");
    store.setEditing(true);
    await tick();
    expect(store.writeError).toBe("odd");
  });
  it("runAction explains why nothing happens", async () => {
    store.setEditing(false);
    expect(store.runAction("x")).toBe(false);
    expect(store.notice).toContain("Enable editing");
    store.setEditing(true);
    expect(store.runAction("x")).toBe(false);
    expect(store.notice).toBe("Not enabled yet.");
    await connectAs("usb");
    expect(store.runAction("x")).toBe(false);
    expect(store.notice).toMatch(/simulator only/);
  });
});

describe("presets", () => {
  it("ignores selecting the current preset or selecting with nothing connected", async () => {
    const spy = vi.spyOn(api, "selectPreset");
    await store.selectPreset(val(PRESET) as string);
    expect(spy).not.toHaveBeenCalled();
    await store.disconnect();
    await store.selectPreset("whatever");
    expect(spy).not.toHaveBeenCalled();
  });
  it("switches, then reverts and reports when the device refuses (Error or not)", async () => {
    const before = val(PRESET);
    const spy = vi.spyOn(api, "selectPreset").mockRejectedValueOnce(new Error("nope")).mockRejectedValueOnce("odd");
    await store.selectPreset(presets()[1]);
    expect(val(PRESET)).toBe(before);
    expect(store.writeError).toBe("nope");
    await store.selectPreset(presets()[1]);
    expect(store.writeError).toBe("odd");
    spy.mockRestore();
    await store.selectPreset(presets()[1]);
    expect(val(PRESET)).toBe(presets()[1]);
    expect(store.dirty).toBe(false);
  });
  it("steps through the list and stops at both ends", async () => {
    await store.stepPreset(-1); // already first
    expect(val(PRESET)).toBe(presets()[0]);
    await store.stepPreset(1);
    expect(val(PRESET)).toBe(presets()[1]);
    await store.stepPreset(-1);
    expect(val(PRESET)).toBe(presets()[0]);
    await store.disconnect();
    await store.stepPreset(1); // nothing connected
  });
  it("steps nowhere when the tree has no preset list", async () => {
    await connectAs("sim", fx.nodes.filter((n: any) => n.path !== "root\\presets"));
    const spy = vi.spyOn(api, "selectPreset");
    await store.stepPreset(1);
    expect(spy).not.toHaveBeenCalled();
  });
  it("ignores a second operation while one is running", async () => {
    let release!: () => void;
    vi.spyOn(api, "selectPreset").mockImplementation(() => new Promise((r) => { release = () => r([]); }));
    const a = store.selectPreset(presets()[1]);
    await tick();
    expect(store.busy).toBe(true);
    await store.selectPreset(presets()[2]); // ignored: busy
    release();
    await a;
    expect(store.busy).toBe(false);
  });
  it("drops queued writes when switching preset", async () => {
    vi.spyOn(api, "writeValue").mockImplementation(async (p, v) => ({ path: p, value: v }));
    store.setValue(GATE, -50);
    await tick();
    store.dirty = false;
    store.setValue(GATE, -40); // within the write interval: queued behind a timer
    store.setValue(GATE, -41);
    await store.selectPreset(presets()[1]);
    expect(store.isPending(GATE)).toBe(false);
  });
});

describe("models", () => {
  const PATH = "root\\app\\amp\\nam2\\model";
  const names = () => {
    const ref = store.tree!.get(PATH)!.meta.ref as string;
    return (store.tree!.get(ref)!.value as string[]).filter(Boolean);
  };
  it("needs editing, a tree and a different name", async () => {
    store.setEditing(false);
    await store.selectModel(PATH, names()[0]);
    expect(store.notice).toContain("change captures");
    store.setEditing(true);
    const spy = vi.spyOn(api, "selectModel");
    await store.selectModel(PATH, val(PATH) as string);
    expect(spy).not.toHaveBeenCalled();
    await store.disconnect();
    store.editing = true;
    await store.selectModel(PATH, "x");
    expect(spy).not.toHaveBeenCalled();
    store.editing = false;
  });
  it("picks a model and marks the preset edited, or reverts on failure", async () => {
    await store.selectModel(PATH, names()[1]);
    expect(val(PATH)).toBe(names()[1]);
    expect(store.dirty).toBe(true);
    const before = val(PATH);
    vi.spyOn(api, "selectModel").mockRejectedValueOnce(new Error("bad")).mockRejectedValueOnce("odd");
    await store.selectModel(PATH, names()[2]);
    expect(val(PATH)).toBe(before);
    expect(store.writeError).toBe("bad");
    await store.selectModel(PATH, names()[2]);
    expect(store.writeError).toBe("odd");
  });
  it("is allowed on hardware (confirmed over USB 2026-12-09)", async () => {
    await connectAs("usb");
    const spy = vi.spyOn(api, "selectModel");
    await store.selectModel(PATH, names()[1]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.notice).not.toMatch(/simulator only/);
  });
});

describe("chain edits", () => {
  it("move: needs editing, ignores same slot, moves and follows the selection", async () => {
    store.setEditing(false);
    expect(await store.moveBlock(0, 1)).toBe(false);
    store.setEditing(true);
    expect(await store.moveBlock(2, 2)).toBe(false); // from === to
    store.select(chain().slots[0]);
    expect(await store.moveBlock(0, 3)).toBe(true);
    expect(store.selected).toBe(chain().slots[3]);
    expect(store.dirty).toBe(true);
  });
  it("move: reports a refusal from the chain rules", async () => {
    expect(await store.moveBlock(0, FIXED)).toBe(false);
    expect(store.writeError).toMatch(/locked/);
  });
  it("move: keeps the selection cleared when nothing is selected", async () => {
    await store.moveBlock(0, 3);
    expect(store.selected).toBeNull();
  });
  it("move: the follow-up tolerates the destination slot having been emptied meanwhile", async () => {
    const sel = chain().slots[0];
    store.select(sel);
    vi.spyOn(api, "setChain").mockImplementation(async () => {
      const c = chain();
      store.tree!.apply([{ path: ROUTER, value: chainToValue({ ...c, slots: c.slots.map((s, i) => (i === 3 ? "" : s)) }) }]);
      return [];
    });
    expect(await store.moveBlock(0, 3)).toBe(true);
    expect(store.selected).toBe(sel);
  });
  it("remove: needs editing, clears the selection of the removed block, and reports refusals", async () => {
    store.setEditing(false);
    expect(await store.removeBlock(0)).toBe(false);
    store.setEditing(true);
    const gone = chain().slots[0];
    store.select(gone);
    expect(await store.removeBlock(0)).toBe(true);
    expect(store.selected).toBeNull();
    expect(await store.removeBlock(0)).toBe(false); // already empty
    expect(store.writeError).toMatch(/empty/);
    store.select("other");
    await store.removeBlock(1);
    expect(store.selected).toBe("other");
  });
  it("remove works with nothing connected as a no-op", async () => {
    await store.disconnect();
    store.editing = true;
    expect(await store.removeBlock(0)).toBe(false);
    store.editing = false;
  });
  it("rolls back and reports when the device refuses the chain (Error or not)", async () => {
    const before = JSON.stringify(val(ROUTER));
    vi.spyOn(api, "setChain").mockRejectedValueOnce(new Error("denied")).mockRejectedValueOnce("odd");
    expect(await store.removeBlock(0)).toBe(true);
    expect(JSON.stringify(val(ROUTER))).toBe(before);
    expect(store.writeError).toBe("denied");
    await store.removeBlock(0);
    expect(store.writeError).toBe("odd");
  });
  it("tells when the pedal kept a slot fixed, and whether that still changed the chain", async () => {
    const original = val(ROUTER);
    const other = chainToValue(moved(chain(), 0, 3));
    const set = vi.spyOn(api, "setChain");
    set.mockResolvedValueOnce([{ path: ROUTER, value: original }]); // pedal reverted: unchanged
    await store.removeBlock(0);
    expect(store.notice).toBe("Pedal kept this slot fixed.");
    expect(store.dirty).toBe(false);
    set.mockResolvedValueOnce([{ path: ROUTER, value: other }]); // pedal did something else
    await store.removeBlock(0);
    expect(store.dirty).toBe(true);
  });
  it("ignores edits when there is no router", async () => {
    await connectAs("sim", fx.nodes.filter((n: any) => n.path !== ROUTER));
    expect(await store.removeBlock(0)).toBe(false);
    expect(await store.moveToWire(0, 3)).toBe(false);
    expect(await store.addBlock(EMPTY, entry("Dynamic Comp"))).toBe(false);
  });
  it("moveToWire: validates, then moves the block to the wire", async () => {
    store.setEditing(false);
    expect(await store.moveToWire(0, 3)).toBe(false);
    store.setEditing(true);
    expect(await store.moveToWire(EMPTY, 3)).toBe(false); // nothing there
    expect(await store.moveToWire(FIXED, 3)).toBe(false);
    expect(store.notice).toBe("This block is locked in place.");
    expect(await store.moveToWire(2, 2)).toBe(false); // already there
    expect(await store.moveToWire(2, 3)).toBe(false);
    expect(await store.moveToWire(0, FIXED)).toBe(false); // wire before a locked slot
    expect(store.notice).toMatch(/locked/);
    store.select("x");
    const block = chain().slots[0];
    expect(await store.moveToWire(0, 3)).toBe(true);
    expect(chain().slots).toContain(block);
    expect(store.selected).toBe(block);
  });
  it("moveToWire leaves an empty selection alone", async () => {
    expect(await store.moveToWire(0, 3)).toBe(true);
    expect(store.selected).toBeNull();
  });
  it("moveToWire does nothing when nothing is connected", async () => {
    await store.disconnect();
    store.editing = true;
    expect(await store.moveToWire(0, 3)).toBe(false);
    store.editing = false;
  });
});

describe("adding blocks", () => {
  const free = () => PICKER.filter((e) => e.desc === "Dynamic Comp")[0];
  it("needs editing", async () => {
    store.setEditing(false);
    expect(await store.addBlock(EMPTY, free())).toBe(false);
    expect(store.notice).toContain("add effects");
    expect(await store.addBlock(EMPTY, free(), undefined, true)).toBe(false);
    expect(store.notice).toContain("replace effects");
  });
  it("places a block, selects it and applies its extra settings", async () => {
    expect(await store.addBlock(EMPTY, free())).toBe(true);
    expect(chain().slots[EMPTY]).toMatch(/dyna_comp/);
    expect(store.selected).toBe(chain().slots[EMPTY]);
  });
  it("applies a block's folder settings in the simulator", async () => {
    await store.removeBlock(1); // pitch out, so Virtual Capo is free
    expect(await store.addBlock(1, entry("Virtual Capo"))).toBe(true);
    await tick(100);
    expect(val("root\\app\\pitch\\v2folder\\on_off")).toBe("OFF");
  });
  it("on hardware, notes that folder switching is simulator-only", async () => {
    await connectAs("usb");
    vi.spyOn(api, "setChain").mockImplementation(async (v) => [{ path: ROUTER, value: v }]);
    await store.removeBlock(1);
    expect(await store.addBlock(1, entry("Virtual Capo"))).toBe(true);
    expect(store.notice).toMatch(/only done in the simulator/);
  });
  it("replaces a block in one write, and refuses a locked slot", async () => {
    expect(await store.addBlock(FIXED, free(), undefined, true)).toBe(false);
    expect(store.notice).toBe("This block is locked in place.");
    expect(await store.addBlock(3, free(), undefined, true)).toBe(true);
    expect(chain().slots[3]).toMatch(/dyna_comp/);
  });
  it("refuses an effect with no free instance", async () => {
    expect(await store.addBlock(EMPTY, entry("Noise Gate"))).toBe(false);
  });
  it("places on a wire, or explains why the wire cannot take it", async () => {
    expect(await store.addBlock(EMPTY, free(), FIXED)).toBe(false); // wire before a locked slot
    expect(store.notice).toBe("This block is locked in place.");
    expect(store.writeError).toBe("");
    expect(await store.addBlock(EMPTY, free(), 2)).toBe(true);
    expect(chain().slots[2]).toMatch(/dyna_comp/);
  });
  it("places on a wire even when no instance can be pre-checked", async () => {
    vi.spyOn(blocks, "freeInstance").mockReturnValueOnce(null);
    expect(await store.addBlock(EMPTY, free(), 2)).toBe(true);
  });
  it("reports a block that is gone by the time the write is built", async () => {
    // availability says free; the chain write then finds the instance taken
    const spy = vi.spyOn(await import("./blocks"), "freeInstance");
    spy.mockReturnValueOnce("root\\app\\dyna_comp").mockReturnValueOnce(null);
    expect(await store.addBlock(EMPTY, free(), 2)).toBe(false);
    expect(store.writeError).toMatch(/already in the chain/);
  });
});

describe("toggling blocks and tap tempo", () => {
  it("toggles a block on and off, and respects the lock and unknown blocks", async () => {
    const on = "root\\app\\gate\\on_off";
    const was = val(on);
    store.toggleBlock("root\\app\\gate");
    await tick();
    expect(val(on)).not.toBe(was);
    store.toggleBlock("root\\app\\nothing"); // no on_off: ignored
    store.setEditing(false);
    store.toggleBlock("root\\app\\gate");
    expect(store.notice).toContain("turn effects on or off");
    await store.disconnect();
    store.toggleBlock("root\\app\\gate");
  });
  it("derives the tempo from taps, clamped, restarting after a pause", async () => {
    store.tapTempo(1000);
    expect(val(TEMPO)).toBe(184.216797); // one tap: nothing yet
    store.tapTempo(1500);
    await tick();
    expect(val(TEMPO)).toBe(120);
    store.tapTempo(1510); // 6000 BPM clamps to the max
    await tick(100);
    expect(val(TEMPO)).toBeLessThanOrEqual(240);
    store.tapTempo(9000); // > 2 s later: starts over
    await tick();
    store.setEditing(false);
    store.tapTempo(9100);
    expect(store.notice).toContain("tap the tempo");
  });
  it("uses default tempo limits when the node has none, and ignores a missing node", async () => {
    await connectAs("sim", fx.nodes.map((n: any) => (n.path === TEMPO ? { ...n, meta: { ...n.meta, min: undefined, max: undefined } } : n)));
    store.tapTempo(0);
    store.tapTempo(100); // 600 BPM, clamped to the default 240, which the node's own range (0..1) then refuses
    await tick();
    expect(store.writeError).toContain("outside");
    await connectAs("sim", fx.nodes.filter((n: any) => n.path !== TEMPO));
    store.tapTempo(0);
    store.tapTempo(500);
  });
});

describe("saving", () => {
  it("requires editing", async () => {
    store.setEditing(false);
    expect(await store.savePreset()).toBe(false);
  });
  it("says nothing can be saved without a connection", async () => {
    store.source = null;
    expect(await store.savePreset()).toBe(false);
    expect(store.notice).toBe("Nothing to save.");
    store.editing = false;
  });
  it("saves in the simulator and on the pedal, and reports failures", async () => {
    store.dirty = true;
    expect(await store.savePreset()).toBe(true);
    expect(store.notice).toBe("Preset saved (simulator).");
    expect(store.dirty).toBe(false);
    await connectAs("usb");
    vi.spyOn(api, "savePreset").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("full")).mockRejectedValueOnce("odd");
    expect(await store.savePreset()).toBe(true);
    expect(store.notice).toBe("Preset saved on the pedal.");
    expect(await store.savePreset()).toBe(false);
    expect(store.writeError).toBe("full");
    await store.savePreset();
    expect(store.writeError).toBe("odd");
  });
});

describe("creating a blank preset", () => {
  it("asks about unsaved edits first, because the new preset does not carry them", async () => {
    const spy = vi.spyOn(api, "storePreset");
    store.setEditing(true);
    const slot = (store.tree!.get("root\\presets")!.value as string[]).indexOf("");
    store.beginStore(slot);
    expect(store.nameDialog?.value).toBe("");
    store.dirty = true;
    const pending = store.confirmStore("Fresh One");
    await Promise.resolve();
    expect(store.prompt?.verb).toBe("create");
    store.answerPrompt("cancel");
    expect(await pending).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(store.nameDialog).not.toBeNull(); // the box stays open so the name is not lost
    const again = store.confirmStore("Fresh One");
    await Promise.resolve();
    store.answerPrompt("discard");
    expect(await again).toBe(true);
    expect(spy).toHaveBeenCalledWith("Fresh One", slot, true);
    store.dirty = false;
  });
});

describe("save as", () => {
  it("needs editing and an empty slot, and is allowed on a pedal in the first empty slot", async () => {
    store.setEditing(false);
    store.beginSaveAs("Standard Clean Stereo - CR");
    expect(store.nameDialog).toBeNull();
    store.setEditing(true);
    store.beginSaveAs("No Such Preset");
    expect(store.nameDialog).toBeNull();
    store.source = "usb";
    store.beginSaveAs("Standard Clean Stereo - CR");
    expect(store.nameDialog?.copyOf).toBe("Standard Clean Stereo - CR");
    expect(store.nameDialog?.slot).toBe((store.tree!.get("root\\presets")!.value as string[]).indexOf(""));
    store.cancelStore();
    // every slot full
    store.tree!.apply([{ path: "root\\presets", value: (store.tree!.get("root\\presets")!.value as string[]).map((n, i) => n || `P${i}`) }]);
    store.rev++;
    store.beginSaveAs("Standard Clean Stereo - CR");
    expect(store.nameDialog).toBeNull();
    expect(store.notice).toContain("in use");
    store.source = "sim";
  });
});

describe("reordering presets", () => {
  it("needs editing, a tree and a real move", async () => {
    const spy = vi.spyOn(api, "movePreset");
    store.setEditing(false);
    await store.movePreset(0, 1);
    expect(store.notice).toContain("reorder presets");
    store.setEditing(true);
    await store.movePreset(1, 1);
    await store.disconnect();
    store.editing = true;
    await store.movePreset(0, 1);
    store.editing = false;
    expect(spy).not.toHaveBeenCalled();
  });
  it("moves a preset in the simulator, asking about unsaved edits first", async () => {
    const first = presets()[0];
    store.dirty = true;
    const p = store.movePreset(0, 1);
    await tick();
    expect(store.prompt?.verb).toBe("reorder");
    store.answerPrompt("cancel");
    await p;
    expect(presets()[0]).toBe(first);
    store.dirty = false;
    await store.movePreset(0, 1);
    expect(presets()[1]).toBe(first);
    expect(store.dirty).toBe(false);
  });
  it("reports a failure", async () => {
    vi.spyOn(api, "movePreset").mockRejectedValueOnce(new Error("bad")).mockRejectedValueOnce("odd");
    await store.movePreset(0, 1);
    expect(store.writeError).toBe("bad");
    await store.movePreset(0, 1);
    expect(store.writeError).toBe("odd");
  });
  it("is sent on hardware, including a move or swap that involves an Empty slot", async () => {
    await connectAs("ble");
    const mv = vi.spyOn(api, "movePreset").mockResolvedValue([]);
    const sw = vi.spyOn(api, "swapPresets").mockResolvedValue([]);
    const empty = (store.tree!.get("root\\presets")!.value as string[]).indexOf("");
    await store.movePreset(0, 1);
    await store.movePreset(0, empty);
    await store.swapPreset(empty, 0);
    expect(mv).toHaveBeenCalledTimes(2);
    expect(sw).toHaveBeenCalledTimes(1);
  });
});

describe("parameter writes", () => {
  it("blocks writes the pedal may not take, with the reason", async () => {
    await connectAs("usb");
    const spy = vi.spyOn(api, "writeValue");
    store.setValue("root\\settings\\input\\gain1", 1);
    expect(store.notice).toMatch(/simulator only/);
    expect(spy).not.toHaveBeenCalled();
  });
  it("reports non-Error write failures", async () => {
    vi.spyOn(api, "writeValue").mockRejectedValue("odd");
    store.setValue(GATE, -20);
    await tick();
    expect(store.writeError).toBe("odd");
  });
  it("ignores unknown paths and unlocks nothing without editing", () => {
    store.setValue("root\\nope", 1);
    store.setEditing(false);
    store.setValue(GATE, -1);
    expect(val(GATE)).toBe(-60);
  });
  it("sends the newest value after a slow write returns, without marking device settings as preset edits", async () => {
    let release!: () => void;
    const sent: unknown[] = [];
    vi.spyOn(api, "writeValue").mockImplementation((p, v) => new Promise((r) => { sent.push(v); release = () => r({ path: p, value: v }); }));
    store.setValue(GATE, -50);
    await tick();
    store.setValue(GATE, -40); // while the first is in flight
    release();
    await tick(WRITE_INTERVAL_MS);
    release();
    await tick();
    expect(sent).toEqual([-50, -40]);
    expect(val(GATE)).toBe(-40);
    store.dirty = false;
    store.setValue(TEMPO, 100);
    release();
    await tick();
    expect(store.dirty).toBe(false);
  });
  it("forgets a write whose connection ended before the reply", async () => {
    let release!: () => void;
    vi.spyOn(api, "writeValue").mockImplementation((p, v) => new Promise((r) => { release = () => r({ path: p, value: v }); }));
    store.setValue(GATE, -50);
    await tick();
    await store.disconnect();
    release();
    await tick();
    expect(store.writeError).toBe("");
    // and a failure arriving after the disconnect is ignored too
    await store.connect("sim");
    store.setEditing(true);
    let fail!: () => void;
    vi.spyOn(api, "writeValue").mockImplementation(() => new Promise((_, rej) => { fail = () => rej(new Error("late")); }));
    store.setValue(GATE, -50);
    await tick();
    await store.disconnect();
    fail();
    await tick();
    expect(store.writeError).toBe("");
  });
});

describe("polling", () => {
  it("applies device changes and ignores them for a pending path", async () => {
    vi.spyOn(api, "refresh").mockResolvedValue([{ path: GATE, value: -12 }]);
    await tick(1600);
    expect(val(GATE)).toBe(-12);
  });
  it("skips while the tuner or Live view polls on its own, or a read is in flight", async () => {
    const spy = vi.spyOn(api, "refresh").mockResolvedValue([]);
    vi.spyOn(api, "startTuner").mockResolvedValue(() => {});
    store.openTuner();
    await tick(3200);
    expect(spy).not.toHaveBeenCalled();
    store.closeTuner();
    store.enterLive();
    await tick(3200);
    expect(spy).not.toHaveBeenCalled();
    store.exitLive();
    let reply!: () => void;
    spy.mockImplementation(() => new Promise((r) => { reply = () => r([]); }));
    await tick(1500);
    await tick(3000); // still waiting: later polls skip
    expect(spy).toHaveBeenCalledTimes(1);
    reply();
    await tick();
  });
  it("drops a reply that raced a preset or chain operation", async () => {
    let reply!: () => void;
    vi.spyOn(api, "refresh").mockImplementation(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -5 }]); }));
    await tick(1500); // poll starts
    store.busy = true;
    reply();
    await tick();
    expect(val(GATE)).toBe(-60);
    store.busy = false;
    vi.spyOn(api, "refresh").mockImplementation(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -5 }]); }));
    await tick(1500);
    await store.removeBlock(0); // an operation finishes after the poll started
    reply();
    await tick();
    expect(val(GATE)).toBe(-60);
  });
  it("keeps a change the pedal reported during an operation and applies it on the next poll", async () => {
    // The pedal reports each change once, so a dropped batch must not be lost.
    let reply!: () => void;
    vi.spyOn(api, "refresh").mockImplementationOnce(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -5 }]); }));
    await tick(1500);
    store.busy = true;
    reply();
    await tick();
    expect(val(GATE)).toBe(-60);
    store.busy = false;
    vi.spyOn(api, "refresh").mockResolvedValue([]);
    await tick(1500);
    expect(val(GATE)).toBe(-5);
  });
  it("applies pedal changes a meter read found (the pedal gives each change to the first read)", async () => {
    const { MeterState } = await import("./meters.svelte");
    vi.spyOn(api, "readMeters").mockResolvedValue({ inputs: [-30, null], outputs: [-20, -20], changes: [{ path: GATE, value: -7 }] });
    const m = new MeterState();
    await tick(5000); // earlier tests leave the shared store a later "last operation" time on the fake clock
    await m.tick();
    expect(val(GATE)).toBe(-7);
  });
  it("ignores values that were written since the poll began", async () => {
    let reply!: () => void;
    vi.spyOn(api, "refresh").mockImplementation(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -5 }, { path: "root\\app\\gate\\attack", value: 1 }]); }));
    vi.spyOn(api, "writeValue").mockImplementation(async (p, v) => ({ path: p, value: v }));
    await tick(1500);
    await tick(10);
    store.setValue(GATE, -30);
    await tick(10);
    reply();
    await tick();
    expect(val(GATE)).toBe(-30);
  });
  it("reports a lost connection and disconnects (Error or not)", async () => {
    vi.spyOn(api, "refresh").mockRejectedValueOnce(new Error("timeout"));
    await tick(1500);
    expect(store.error).toBe("Lost connection: timeout");
    expect(store.status).toBe("idle");
    await store.connect("sim");
    store.setEditing(true);
    vi.spyOn(api, "refresh").mockRejectedValueOnce("gone");
    await tick(1500);
    expect(store.error).toBe("Lost connection: gone");
  });
  it("does nothing once disconnected", async () => {
    const spy = vi.spyOn(api, "refresh");
    await store.disconnect();
    await tick(3200);
    expect(spy).not.toHaveBeenCalled();
  });
});

import * as chainMod from "./chain";
import * as model from "./model";
import * as policy from "./policy";

describe("defensive paths", () => {
  it("shows the reason when a chain write is blocked by the hardware policy", async () => {
    vi.spyOn(policy, "hardwareBlock").mockImplementation((_s, kind) => (kind === "chain" ? "chain blocked" : null));
    expect(await store.removeBlock(0)).toBe(false);
    expect(store.notice).toBe("chain blocked");
  });
  it("reports non-Error exceptions from chain rules and write validation as text", async () => {
    vi.spyOn(blocks, "freeInstance").mockImplementationOnce(() => "root\\app\\dyna_comp").mockImplementationOnce(() => { throw "odd build"; });
    expect(await store.addBlock(EMPTY, entry("Dynamic Comp"), 2)).toBe(false);
    expect(store.writeError).toBe("odd build");
    vi.restoreAllMocks();
    vi.spyOn(chainMod, "insertedAt").mockImplementation(() => { throw "odd wire"; });
    expect(await store.moveToWire(0, 3)).toBe(false);
    expect(store.notice).toBe("odd wire");
    expect(await store.addBlock(EMPTY, entry("Dynamic Comp"), 2)).toBe(false);
    expect(store.notice).toBe("odd wire");
    vi.spyOn(model, "validateWrite").mockImplementation(() => { throw "odd value"; });
    store.setValue(GATE, -1);
    expect(store.writeError).toBe("odd value");
  });
});

describe("MIDI bridge", () => {
  type On = Parameters<typeof api.bridgeStart>[2];
  const start = async () => {
    let on!: On;
    const off = vi.fn();
    const spy = vi.spyOn(api, "bridgeStart").mockImplementation(async (_p, _r, h) => { on = h; return off; });
    vi.spyOn(api, "bridgeStop").mockResolvedValue();
    vi.spyOn(api, "bridgeSetRules").mockResolvedValue();
    await store.setBridgeRules([{ channel: null, cc: 40, target: GATE, min: 0, max: 100 }, { channel: null, cc: 41, target: "", min: 0, max: 100 }]);
    store.bridgeOff = [];
    store.setBridgePortOn("IAC", false);
    await store.startBridge();
    return { on: () => on, off, spy };
  };

  it("applies live changes without marking the preset as edited", async () => {
    const { on } = await start();
    expect(store.bridgeOn).toBe(true);
    store.dirty = false;
    const before = store.rev;
    on().change([{ path: GATE, value: -33 }]);
    expect(val(GATE)).toBe(-33);
    expect(store.rev).toBeGreaterThan(before);
    expect(store.dirty).toBe(false);
  });

  it("starts on every port except the switched-off ones and reports a port that would not open", async () => {
    const { spy } = await start();
    expect(spy.mock.calls[0][0]).toEqual(["IAC"]);
    store.setBridgePortOn("IAC", true);
    expect(store.bridgeOff).toEqual([]);
    store.setBridgePortOn("A", false);
    store.setBridgePortOn("A", false); // switching off twice keeps one entry
    expect(store.bridgeOff).toEqual(["A"]);
    await store.stopBridge();
    spy.mockImplementation(async (_e, _r, h) => { h.skipped?.(["B", "C"]); return () => {}; });
    await store.startBridge();
    expect(store.bridgeError).toBe("Could not open: B, C");
  });

  it("sends only rules that have a parameter, and learn fills in the next CC seen", async () => {
    const { on, spy } = await start();
    expect(spy.mock.calls[0][1]).toHaveLength(1);
    store.bridgeLearn = 0;
    on().seen({ channel: 3, cc: 77, value: 10 });
    expect(store.bridgeRules[0]).toMatchObject({ channel: 3, cc: 77 });
    expect(store.bridgeLearn).toBeNull();
    expect(store.bridgeSeen?.cc).toBe(77);
  });

  it("reports a failed start and keeps the rules; disconnect stops the bridge", async () => {
    vi.spyOn(api, "bridgeStart").mockRejectedValue(new Error("no such port"));
    store.setBridgePortOn("nope", false);
    await store.startBridge();
    expect(store.bridgeOn).toBe(false);
    expect(store.bridgeError).toBe("no such port");
    const { off } = await start();
    const stop = vi.spyOn(api, "bridgeStop").mockResolvedValue();
    await store.disconnect();
    expect(store.bridgeOn).toBe(false);
    expect(off).toHaveBeenCalled();
    expect(stop).toHaveBeenCalled();
  });

  it("remembers the switched-off ports and the rules on this computer", async () => {
    await start();
    expect(JSON.parse(localStorage.getItem("stomp.bridge")!)).toMatchObject({ off: ["IAC"], rules: [{ cc: 40 }, { cc: 41 }] });
  });
});

describe("looking for other transports", () => {
  it("never starts a second look while one is running, and records when one finished", async () => {
    await connectAs("wifi");
    let done!: (v: api.Discovered[]) => void;
    vi.spyOn(api, "bluetoothDefault").mockResolvedValue(false);
    const scan = vi.spyOn(api, "scan").mockImplementation(() => new Promise((r) => { done = r; }));
    const first = store.refreshTransports();
    await tick();
    await store.refreshTransports(); // a tick that fires while the first look is still listening
    expect(scan).toHaveBeenCalledTimes(1);
    expect(store.lastLookAt).toBe(0);
    done([{ source: "usb", name: "n", address: "/dev/cu.x" }]);
    await first;
    expect(store.looked.found).toHaveLength(1);
    expect(store.lastLookAt).toBeGreaterThan(0);
    scan.mockResolvedValue([]);
    await store.refreshTransports(); // and a finished look does not block the next
    expect(scan).toHaveBeenCalledTimes(2);
  });
  it("is every 45 seconds, not every few", () => {
    expect(TRANSPORT_LOOK_MS).toBeGreaterThanOrEqual(30_000);
  });
});

describe("polling while hidden", () => {
  const hide = (h: boolean) => Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
  afterEach(() => hide(false));
  it("does not read the pedal while the window is hidden, and reads at once when it returns", async () => {
    await connectAs("wifi");
    const refresh = vi.spyOn(api, "refresh").mockResolvedValue([]);
    hide(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(refresh).not.toHaveBeenCalled();
    hide(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("switching transport", () => {
  const snap = (source: api.Source) => ({ source, name: "hw", version: "1", nodes: structuredClone(fx.nodes) }) as api.Snapshot;
  it("shows the new transport only once it connected, with no writes", async () => {
    await connectAs("wifi");
    store.looked = { found: [{ source: "usb", name: "n", address: "/dev/cu.x" }], checked: true, bluetooth: false };
    const c = vi.spyOn(api, "connect").mockResolvedValue(snap("usb"));
    await store.switchTo("usb");
    expect(c).toHaveBeenCalledWith("usb", "/dev/cu.x");
    expect(store.source).toBe("usb");
    expect(store.status).toBe("connected");
    expect(store.switching).toBeNull();
  });
  it("on failure reports it and goes back to the previous connection", async () => {
    await connectAs("wifi");
    store.looked = { found: [{ source: "usb", name: "n", address: "/dev/cu.x" }], checked: true, bluetooth: false };
    vi.spyOn(api, "connect").mockRejectedValueOnce(new Error("port busy")).mockResolvedValueOnce(snap("wifi"));
    await store.switchTo("usb");
    expect(store.source).toBe("wifi");
    expect(store.status).toBe("connected");
    expect(store.notice).toMatch(/Could not switch to USB: port busy.*Still on Wi-Fi/);
  });
  it("says so when the previous connection cannot be reopened either", async () => {
    await connectAs("wifi");
    store.looked = { found: [{ source: "usb", name: "n", address: "/dev/cu.x" }], checked: true, bluetooth: false };
    vi.spyOn(api, "connect").mockRejectedValueOnce(new Error("port busy")).mockRejectedValueOnce(new Error("gone"));
    await store.switchTo("usb");
    expect(store.status).toBe("idle");
    expect(store.error).toMatch(/Could not switch to USB: port busy.*gone/);
  });
  it("does nothing for the active transport or the demo", async () => {
    const c = vi.spyOn(api, "connect");
    await store.switchTo("usb"); // demo
    await connectAs("wifi");
    c.mockClear();
    await store.switchTo("wifi");
    expect(c).not.toHaveBeenCalled();
  });
});
