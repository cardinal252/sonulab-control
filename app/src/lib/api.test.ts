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
