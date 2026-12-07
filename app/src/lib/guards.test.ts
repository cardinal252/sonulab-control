// Guard and failure paths of the MIDI bridge class, undo/redo and A/B compare, and the snapshot Library.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { MidiBridge } from "./bridge.svelte";
import { modelOptions } from "./model";
import { store } from "./store.svelte";

const GATE = "root\\app\\gate\\threshold";
const settle = async () => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(100); };

describe("MidiBridge", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
  const make = (connected = true) => {
    const applied: unknown[] = [];
    const b = new MidiBridge({ connected: () => connected, applyChanges: (c) => applied.push(c), setNotice: () => {} });
    return { b, applied };
  };
  it("does not start without a connection or twice, and reports a failed start", async () => {
    const start = vi.spyOn(api, "bridgeStart");
    await make(false).b.start();
    expect(start).not.toHaveBeenCalled();
    const { b } = make();
    start.mockRejectedValueOnce(new Error("no port")).mockRejectedValueOnce("odd");
    await b.start();
    expect(b.on).toBe(false);
    expect(b.error).toBe("no port");
    await b.start();
    expect(b.error).toBe("odd");
  });
  it("routes events, learns a CC into the chosen rule, and stops", async () => {
    let cb!: Parameters<typeof api.bridgeStart>[2];
    const off = vi.fn();
    vi.spyOn(api, "bridgeStart").mockImplementation(async (_p, _r, on) => { cb = on; return off; });
    const setRules = vi.spyOn(api, "bridgeSetRules").mockResolvedValue();
    vi.spyOn(api, "bridgeStop").mockResolvedValue();
    const { b, applied } = make();
    b.setPortOn("IAC", false);
    await b.setRules([{ channel: null, cc: 1, target: "root\\a", min: 0, max: 100 }, { channel: null, cc: 2, target: "", min: 0, max: 100 }]);
    expect(setRules).not.toHaveBeenCalled(); // not running yet: only remembered
    await b.start();
    expect(b.on).toBe(true);
    await b.start(); // already on
    cb.change([{ path: "root\\a", value: 1 }]);
    expect(applied).toHaveLength(1);
    cb.seen({ channel: 3, cc: 9, value: 1 });
    expect(b.seen?.cc).toBe(9);
    expect(b.rules[0].cc).toBe(1); // not learning: rules unchanged
    b.learn = 0;
    cb.seen({ channel: 4, cc: 21, value: 5 });
    await vi.waitFor(() => expect(b.rules[0]).toMatchObject({ channel: 4, cc: 21 }));
    expect(b.learn).toBeNull();
    expect(setRules).toHaveBeenLastCalledWith([expect.objectContaining({ cc: 21 })]); // the empty-target rule is not sent
    b.learn = 7; // a rule that does not exist
    cb.seen({ channel: 1, cc: 1, value: 1 });
    expect(b.learn).toBe(7);
    cb.error("late");
    expect(b.error).toBe("late");
    setRules.mockRejectedValueOnce(new Error("rules"));
    await b.setRules(b.rules);
    expect(b.error).toBe("rules");
    await b.stop();
    expect(off).toHaveBeenCalled();
    expect(b.on).toBe(false);
  });
  it("reports a failed stop", async () => {
    vi.spyOn(api, "bridgeStop").mockRejectedValueOnce(new Error("stuck")).mockRejectedValueOnce("odd");
    const { b } = make();
    await b.stop();
    expect(b.error).toBe("stuck");
    await b.stop();
    expect(b.error).toBe("odd");
  });
});

describe("undo, redo and compare guards", () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
    await store.connect("sim");
    store.setEditing(true);
  });
  afterEach(async () => { await store.disconnect(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("undo, redo and compare do nothing without a pedal, and undo/redo do nothing with an empty history", async () => {
    await store.undo(); await store.redo(); // nothing recorded yet
    expect(store.canUndo).toBe(false);
    await store.toggleCompare();
    expect(store.notice).toMatch(/Nothing to compare/);
    await store.disconnect();
    await store.undo(); await store.redo(); await store.toggleCompare();
    expect(store.compare).toBeNull();
    expect(store.diffFromSaved()).toBeNull();
    expect(store.currentSnapshot()).toBeNull();
  });
  it("needs editing unlocked to compare, and says when the saved sound or the edit cannot be shown", async () => {
    store.setValue(GATE, -20); await settle();
    store.setEditing(false);
    await store.toggleCompare();
    expect(store.compare).toBeNull();
    store.setEditing(true);
    const write = vi.spyOn(store, "setValue");
    write.mockImplementation(() => { store.writeError = "refused"; });
    await store.toggleCompare();
    expect(store.compare).toBeNull();
    expect(store.notice).toMatch(/Could not show the saved sound/);
    write.mockRestore();
    store.writeError = "";
    await store.toggleCompare();
    await settle();
    expect(store.compare).toBe("saved");
    expect(store.diffFromSaved()).not.toBeNull();
    vi.spyOn(store, "setValue").mockImplementation(() => { store.writeError = "refused"; });
    await store.toggleCompare();
    expect(store.notice).toMatch(/Could not switch/);
  });
  it("undoing a model choice re-selects the old model, and gives up (keeping the redo) when the pedal will not", async () => {
    const MODEL = "root\\app\\amp\\model";
    const opts = modelOptions(store.tree!, store.tree!.get(MODEL)!);
    const old = String(store.tree!.get(MODEL)!.value);
    const other = opts.find((o) => o !== old)!;
    await store.selectModel(MODEL, other); await settle();
    expect(store.tree!.get(MODEL)!.value).toBe(other);
    await store.undo(); await settle();
    expect(store.tree!.get(MODEL)!.value).toBe(old);
    await store.redo(); await settle();
    expect(store.tree!.get(MODEL)!.value).toBe(other);
    vi.spyOn(store, "selectModel").mockResolvedValue(undefined); // the pedal does not take it
    await store.undo(); await settle();
    expect(store.tree!.get(MODEL)!.value).toBe(other);
  });
});
