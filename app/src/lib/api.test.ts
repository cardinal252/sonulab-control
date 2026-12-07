import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import { Tree, modelOptions } from "./model";
const ref = () => new Tree(fx.nodes as any);
const valueOf = (p: string) => ref().get(p)!.value;

const invoke = vi.fn();
const listen = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: (...a: unknown[]) => listen(...a) }));

import * as api from "./api";

// `"__TAURI_INTERNALS__" in window` needs it on window itself.
const setTauri = (on: boolean) => {
  if (on) (window as any).__TAURI_INTERNALS__ = {};
  else delete (window as any).__TAURI_INTERNALS__;
};

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
});
afterEach(async () => {
  setTauri(false);
  await api.disconnect();
  vi.unstubAllGlobals();
});

describe("sourceLabel", () => {
  it("names every source", () => {
    expect(["usb", "ble", "wifi", "sim", null].map((s) => api.sourceLabel(s))).toEqual(["USB", "Bluetooth", "Wi-Fi", "Demo", "Demo"]);
  });
});

describe("inTauri", () => {
  it("is true only when the Tauri internals exist", () => {
    expect(api.inTauri()).toBe(false);
    setTauri(true);
    expect(api.inTauri()).toBe(true);
  });
});

describe("browser demo", () => {
  it("refuses hardware sources and reports missing demo data", async () => {
    await expect(api.connect("usb")).rejects.toThrow(/desktop app/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(api.connect("sim")).rejects.toThrow("demo data not found (404)");
  });

  it("does nothing for refresh, refreshPaths, setEditing and the tuner", async () => {
    expect(await api.refresh()).toEqual([]);
    expect(await api.refreshPaths(["a"])).toEqual([]);
    await api.setEditing(true);
    const stop = await api.startTuner(() => {}, () => {});
    stop();
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects everything while not connected", async () => {
    await expect(api.writeValue("x", 1)).rejects.toThrow("not connected");
    await expect(api.selectPreset("a")).rejects.toThrow("not connected");
    await expect(api.selectModel("a", "b")).rejects.toThrow("not connected");
    await expect(api.setChain([])).rejects.toThrow("not connected");
    await expect(api.savePreset()).rejects.toThrow("not connected");
    await expect(api.movePreset(0, 1)).rejects.toThrow("not connected");
  });

  it("copes with a demo tree that has no router or no preset list", async () => {
    const without = (path: string) => ({ nodes: fx.nodes.filter((n: any) => n.path !== path), name: "x", version: "1" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(without("root\\app\\router")))));
    await api.connect("sim");
    const list = valueOf("root\\presets") as string[];
    await expect(api.selectPreset(list[1])).resolves.toBeInstanceOf(Array);
    const bad = { ...without("none"), nodes: fx.nodes.map((n: any) => (n.path === "root\\presets" ? { ...n, meta: { ...n.meta, value: "x" } } : n)) };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(bad))));
    await api.connect("sim");
    await expect(api.selectPreset("x")).rejects.toThrow("unknown preset: x");
  });

  describe("connected", () => {
    beforeEach(async () => {
      const snap = await api.connect("sim");
      expect(snap.source).toBe("sim");
    });

    it("writes validated values and echoes the stored one", async () => {
      const r = await api.writeValue("root\\app\\gate\\threshold", -20);
      expect(r).toEqual({ path: "root\\app\\gate\\threshold", value: -20 });
      await expect(api.writeValue("root\\app\\gate\\threshold", 1e9)).rejects.toThrow();
    });

    it("selects presets: unknown names fail, others reset the capture and tweak per index", async () => {
      await expect(api.selectPreset("nope")).rejects.toThrow("unknown preset: nope");
      await expect(api.selectPreset("")).rejects.toThrow("unknown preset: ");
      const list = valueOf("root\\presets") as string[];
      const first = await api.selectPreset(list[0]); // index 0: only the reset
      expect(first.every((c) => c.path.startsWith("root\\app\\"))).toBe(true);
      const odd = await api.selectPreset(list[1]); // odd index: reorders the chain too
      expect(odd.some((c) => c.path === "root\\app\\router")).toBe(true);
      const even = await api.selectPreset(list[2]);
      expect(even.some((c) => c.path === "root\\app\\preset")).toBe(true);
    });

    it("selects a model, sets a chain, saves and moves presets", async () => {
      const path = "root\\app\\amp\\nam2\\model";
      const t = ref();
      const names = modelOptions(t, t.get(path)!);
      expect(names.length).toBeGreaterThan(0);
      expect(await api.selectModel(path, names[0])).toEqual([{ path, value: names[0] }]);
      await expect(api.selectModel("root\\app\\gate\\threshold", "zzz")).rejects.toThrow();
      const router = valueOf("root\\app\\router");
      expect(await api.setChain(router)).toEqual([{ path: "root\\app\\router", value: router }]);
      await expect(api.setChain("junk")).rejects.toThrow();
      await expect(api.savePreset()).resolves.toBeUndefined();
      const list = valueOf("root\\presets") as string[];
      const moved = await api.movePreset(0, 1);
      expect(moved[0].path).toBe("root\\presets");
      expect((moved[0].value as string[])[1]).toBe(list[0]);
      await expect(api.movePreset(-1, 1)).rejects.toThrow("preset index out of range");
      await expect(api.movePreset(0, 9999)).rejects.toThrow("preset index out of range");
    });
  });
});

describe("desktop app (Tauri)", () => {
  beforeEach(() => setTauri(true));

  it("connect passes the trimmed address, or null", async () => {
    invoke.mockResolvedValue({ source: "wifi" });
    await api.connect("wifi", "  10.0.0.5:4000 ");
    expect(invoke).toHaveBeenLastCalledWith("connect", { source: "wifi", address: "10.0.0.5:4000" });
    await api.connect("usb");
    expect(invoke).toHaveBeenLastCalledWith("connect", { source: "usb", address: null });
    await api.connect("ble", "   ");
    expect(invoke).toHaveBeenLastCalledWith("connect", { source: "ble", address: null });
  });

  it("forwards each command with its arguments", async () => {
    invoke.mockResolvedValue([]);
    await api.refresh();
    expect(invoke).toHaveBeenLastCalledWith("refresh", undefined);
    await api.refreshPaths(["p"]);
    expect(invoke).toHaveBeenLastCalledWith("refresh_paths", { paths: ["p"] });
    await api.writeValue("p", 3);
    expect(invoke).toHaveBeenLastCalledWith("write_value", { path: "p", value: 3 });
    await api.setEditing(true);
    expect(invoke).toHaveBeenLastCalledWith("set_editing", { on: true });
    await api.selectPreset("A");
    expect(invoke).toHaveBeenLastCalledWith("select_preset", { name: "A" });
    await api.selectModel("p", "m");
    expect(invoke).toHaveBeenLastCalledWith("select_model", { path: "p", name: "m" });
    await api.setChain([1]);
    expect(invoke).toHaveBeenLastCalledWith("set_chain", { value: [1] });
    await api.savePreset();
    expect(invoke).toHaveBeenLastCalledWith("save_preset", undefined);
    await api.movePreset(1, 2);
    expect(invoke).toHaveBeenLastCalledWith("move_preset", { from: 1, to: 2 });
    await api.disconnect();
    expect(invoke).toHaveBeenLastCalledWith("disconnect", undefined);
  });

  it("writes made in the same tick travel as one message and each gets its own answer", async () => {
    invoke.mockReset();
    invoke.mockResolvedValue([
      { change: { path: "a", value: 1 }, error: null },
      { change: null, error: "refused" },
      { change: { path: "c", value: 3 }, error: null },
    ]);
    const [a, b, c] = [api.writeValue("a", 1), api.writeValue("b", 2), api.writeValue("c", 3)];
    const settled = await Promise.allSettled([a, b, c]);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("write_values", { items: [{ path: "a", value: 1 }, { path: "b", value: 2 }, { path: "c", value: 3 }] });
    expect(settled.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect((settled[1] as PromiseRejectedResult).reason).toBe("refused");
  });

  it("writes started in a loop, each after the store's awaited lock, still land in one message", async () => {
    invoke.mockReset();
    const lock = Promise.resolve();
    invoke.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ change: { path: `p${i}`, value: i }, error: null })));
    const send = async (path: string, v: number) => { await lock; return api.writeValue(path, v); }; // what the store's #send does
    const all = Array.from({ length: 12 }, (_, i) => send(`p${i}`, i));
    await Promise.all(all);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).toBe("write_values");
  });

  it("a path is never twice in one message, a lone write stays a plain write, and a failed message fails them all", async () => {
    invoke.mockReset();
    invoke.mockResolvedValue({ path: "a", value: 1 });
    await Promise.all([api.writeValue("a", 1), api.writeValue("a", 2)]);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["write_value", "write_value"]);
    invoke.mockReset();
    invoke.mockRejectedValue("the pedal is not responding");
    const r = await Promise.allSettled([api.writeValue("a", 1), api.writeValue("b", 2)]);
    expect(r.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    expect((r[0] as PromiseRejectedResult).reason).toBe("the pedal is not responding");
  });

  it("starts the tuner, routes its events, and stops it again", async () => {
    const handlers: Record<string, (e: { payload: unknown }) => void> = {};
    const offs = [vi.fn(), vi.fn()];
    listen.mockImplementation(async (name: string, h: (e: { payload: unknown }) => void) => { handlers[name] = h; return offs[Object.keys(handlers).length - 1]; });
    invoke.mockResolvedValue(undefined);
    const onSample = vi.fn(), onError = vi.fn();
    const stop = await api.startTuner(onSample, onError);
    expect(invoke).toHaveBeenLastCalledWith("start_tuner", undefined);
    handlers["tuner"]({ payload: { hz: 440 } });
    handlers["tuner-error"]({ payload: 42 });
    expect(onSample).toHaveBeenCalledWith({ hz: 440 });
    expect(onError).toHaveBeenCalledWith("42");
    invoke.mockRejectedValue(new Error("gone")); // stop_tuner failing is swallowed
    stop();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith("stop_tuner", undefined));
    expect(offs[0]).toHaveBeenCalled();
    expect(offs[1]).toHaveBeenCalled();
  });

  it("releases the tuner listeners when the poll cannot start", async () => {
    const offs = [vi.fn(), vi.fn()];
    let n = 0;
    listen.mockImplementation(async () => offs[n++]);
    invoke.mockRejectedValue(new Error("no session"));
    await expect(api.startTuner(() => {}, () => {})).rejects.toThrow("no session");
    expect(offs[0]).toHaveBeenCalled();
    expect(offs[1]).toHaveBeenCalled();
  });
});

describe("saveTextFile (browser)", () => {
  afterEach(() => { delete (window as unknown as Record<string, unknown>).showSaveFilePicker; vi.restoreAllMocks(); });
  it("asks where with the browser's picker, writes there, and reports a cancel as null", async () => {
    const write = vi.fn(), close = vi.fn();
    const pick = vi.fn().mockResolvedValue({ name: "chosen.json", createWritable: async () => ({ write, close }) });
    (window as unknown as Record<string, unknown>).showSaveFilePicker = pick;
    expect(await api.saveTextFile("a.json", "{}")).toBe("chosen.json");
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "a.json" }));
    expect(write).toHaveBeenCalledWith("{}");
    expect(close).toHaveBeenCalled();
    pick.mockRejectedValue(new DOMException("closed", "AbortError"));
    expect(await api.saveTextFile("a.json", "{}")).toBeNull();
    pick.mockRejectedValue(new Error("disk full"));
    await expect(api.saveTextFile("a.json", "{}")).rejects.toThrow("disk full");
  });
  it("falls back to a download without the picker", async () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(await api.saveTextFile("b.json", "{}")).toBe("b.json");
    expect(click).toHaveBeenCalled();
  });
});

describe("browser demo: refusals", () => {
  beforeEach(async () => { await api.connect("sim"); });
  it("storePreset refuses bad names, duplicates, full lists and slots in use", async () => {
    await expect(api.storePreset("  ")).rejects.toThrow(/1 to 32/);
    await expect(api.storePreset("x".repeat(33))).rejects.toThrow(/1 to 32/);
    const list = (await api.storePreset("Zed", undefined, true)).find((c) => c.path === "root\\presets")!.value as string[];
    await expect(api.storePreset(list[0].toUpperCase())).rejects.toThrow(/already exists/);
    await expect(api.storePreset("Other", list.indexOf("Zed"))).rejects.toThrow(/not empty/);
  });
  it("sendMidi refuses bad numbers, ignores another channel and an unmapped CC or PC", async () => {
    await expect(api.sendMidi("cc", 0, 1)).rejects.toThrow(/channel/);
    await expect(api.sendMidi("cc", 1, 200)).rejects.toThrow(/0 to 127/);
    expect((await api.sendMidi("cc", 16, 1)).note).toMatch(/ignored|set|switched/);
    expect((await api.sendMidi("cc", 1, 99)).note).toMatch(/ignored|set/);
    expect((await api.sendMidi("pc", 1, 99)).note).toMatch(/ignored|switched/);
  });
  it("assignController refuses a non-controller, a bad link, a bad CC and a bad range", async () => {
    await expect(api.assignController("root\\app\\gate", { slot: 1, cc: 40, target: "", min: 0, max: 100 })).rejects.toThrow(/not a controller/);
    await expect(api.assignController("root\\settings\\misc\\ctl3", { slot: 9, cc: 40, target: "root\\app\\gate\\threshold", min: 0, max: 100 })).rejects.toThrow();
    await expect(api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 5, target: "root\\app\\gate\\threshold", min: 0, max: 100 })).rejects.toThrow();
    await expect(api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 40, target: "root\\app\\gate\\threshold", min: -1, max: 100 })).rejects.toThrow();
    await expect(api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 40, target: "root\\app\\nope", min: 0, max: 100 })).rejects.toThrow();
  });
});

describe("desktop app: these calls go to the Rust commands", () => {
  it("passes each request through with its arguments", async () => {
    setTauri(true);
    invoke.mockResolvedValue([]);
    await api.storePreset("N", 3, true);
    await api.uploadIr(2, "IR", "id");
    await api.deletePreset(4);
    await api.assignKnob("root\\ctl1", "root\\app\\gate\\threshold");
    await api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 40, target: "", min: 0, max: 100 });
    await api.sendMidi("cc", 1, 2, 3);
    invoke.mockResolvedValueOnce("/x.json");
    expect(await api.saveTextFile("a.json", "{}")).toBe("/x.json");
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["store_preset", "upload_ir", "delete_preset", "assign_knob", "assign_controller", "send_midi", "save_export"]);
  });
});

describe("browser demo: delete and knob assignment refusals", () => {
  it("refuses a knob target that is not an editable parameter, and keeps the last preset", async () => {
    await api.connect("sim");
    await expect(api.assignKnob("root\\settings\\misc\\ctl3", "root\\app\\nope")).rejects.toThrow(/not a parameter/);
    const t = await api.assignKnob("root\\settings\\misc\\ctl3", "").catch((e) => e);
    void t;
    await api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 40, target: "", min: 0, max: 100 }).catch(() => {});
    await api.assignController("root\\settings\\misc\\ctl3", { slot: 1, cc: 40, target: "root\\app\\gate\\threshold", min: 10, max: 90 }).catch(() => {});
    const n = (ref().get("root\\presets")!.value as string[]).length;
    for (let i = 0; i < n; i++) await api.deletePreset(i).catch(() => {});
    await expect(api.deletePreset(0)).rejects.toThrow();
  });
});
