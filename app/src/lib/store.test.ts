import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";
import { store, WRITE_INTERVAL_MS } from "./store.svelte";

const GATE = "root\\app\\gate\\threshold";
const ON = "root\\app\\gate\\on_off";
const val = (p: string) => store.tree!.get(p)!.value;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
});
afterEach(async () => {
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("editing mode", () => {
  it("defaults to off, ignores writes while off, and resets on disconnect", async () => {
    store.setEditing(false);
    const spy = vi.spyOn(api, "writeValue");
    store.setValue(GATE, -10);
    await vi.advanceTimersByTimeAsync(200);
    expect(spy).not.toHaveBeenCalled();
    expect(val(GATE)).toBe(-60);
    store.setEditing(true);
    expect(store.editing).toBe(true);
    await store.disconnect();
    expect(store.editing).toBe(false);
  });
});

describe("writes", () => {
  it("applies optimistically, then reconciles with the device reply", async () => {
    vi.spyOn(api, "writeValue").mockResolvedValue({ path: GATE, value: -19.5 });
    store.setValue(GATE, -20);
    expect(val(GATE)).toBe(-20); // optimistic, before the reply
    await vi.advanceTimersByTimeAsync(0);
    expect(val(GATE)).toBe(-19.5); // device's answer wins
    expect(store.isPending(GATE)).toBe(false);
  });

  it("works against the in-memory demo device end to end", async () => {
    store.setValue(ON, "ON");
    await vi.advanceTimersByTimeAsync(0);
    expect(val(ON)).toBe("ON");
    expect(store.writeError).toBe("");
  });

  it("reverts and reports an error when the device rejects, and the error is dismissible", async () => {
    vi.spyOn(api, "writeValue").mockRejectedValue(new Error("device says no"));
    store.setValue(GATE, -20);
    expect(val(GATE)).toBe(-20);
    await vi.advanceTimersByTimeAsync(0);
    expect(val(GATE)).toBe(-60);
    expect(store.writeError).toBe("device says no");
    store.dismissWriteError();
    expect(store.writeError).toBe("");
  });

  it("rejects invalid values locally without calling the backend", async () => {
    const spy = vi.spyOn(api, "writeValue");
    store.setValue(GATE, 1e9);
    store.setValue(ON, "MAYBE");
    store.setValue("root\\sys\\_name", "x");
    store.setValue("root\\presets", []);
    await vi.advanceTimersByTimeAsync(200);
    expect(spy).not.toHaveBeenCalled();
    expect(val(GATE)).toBe(-60);
    expect(store.writeError).not.toBe("");
  });

  it("coalesces a drag to ~20 writes/s and always sends the final value", async () => {
    const sent: unknown[] = [];
    vi.spyOn(api, "writeValue").mockImplementation(async (path, v) => { sent.push(v); return { path, value: v }; });
    for (let i = 1; i <= 50; i++) { store.setValue(GATE, -60 + i * 0.1); await vi.advanceTimersByTimeAsync(5); } // 250 ms of dragging
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 3);
    expect(sent.length).toBeLessThanOrEqual(Math.ceil(250 / WRITE_INTERVAL_MS) + 2);
    expect(sent.length).toBeGreaterThan(1);
    expect(sent[sent.length - 1]).toBeCloseTo(-55, 5);
    expect(val(GATE)).toBeCloseTo(-55, 5);
    expect(store.isPending(GATE)).toBe(false);
  });

  it("a failure mid-drag reverts to the last confirmed value", async () => {
    let n = 0;
    vi.spyOn(api, "writeValue").mockImplementation(async (path, v) => {
      if (++n === 2) throw new Error("boom");
      return { path, value: v };
    });
    store.setValue(GATE, -50);
    await vi.advanceTimersByTimeAsync(0);
    expect(val(GATE)).toBe(-50);
    store.setValue(GATE, -40);
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
    expect(val(GATE)).toBe(-50);
    expect(store.writeError).toBe("boom");
  });

  it("polling does not overwrite a value that is being written", async () => {
    let release!: () => void;
    vi.spyOn(api, "writeValue").mockImplementation((path, v) => new Promise((r) => { release = () => r({ path, value: v }); }));
    store.setValue(GATE, -20);
    await vi.advanceTimersByTimeAsync(0);
    vi.spyOn(api, "refresh").mockResolvedValue([{ path: GATE, value: -60 }]);
    await vi.advanceTimersByTimeAsync(1600);
    expect(val(GATE)).toBe(-20);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(val(GATE)).toBe(-20);
  });

  it("a poll that started before a write finished cannot roll the write back", async () => {
    vi.spyOn(api, "writeValue").mockImplementation(async (path, v) => ({ path, value: v }));
    let reply!: () => void;
    vi.spyOn(api, "refresh").mockImplementation(() => new Promise((r) => { reply = () => r([{ path: GATE, value: -60 }]); }));
    await vi.advanceTimersByTimeAsync(1600); // poll starts and waits for the device
    store.setValue(GATE, -20);
    await vi.advanceTimersByTimeAsync(0); // write completes, no longer pending
    expect(store.isPending(GATE)).toBe(false);
    reply(); // the stale reply arrives afterwards
    await vi.advanceTimersByTimeAsync(0);
    expect(val(GATE)).toBe(-20);
  });
});
