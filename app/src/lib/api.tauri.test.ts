// The desktop-app branches of api.ts: each call is forwarded to its Rust command (mocked), and the MIDI bridge events.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const listen = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: (...a: unknown[]) => listen(...a) }));

import * as api from "./api";

const setTauri = (on: boolean) => {
  if (on) (window as any).__TAURI_INTERNALS__ = {};
  else delete (window as any).__TAURI_INTERNALS__;
};
beforeEach(() => { invoke.mockReset(); listen.mockReset(); setTauri(true); });
afterEach(() => { setTauri(false); });

describe("MIDI bridge in the browser", () => {
  beforeEach(() => setTauri(false));
  it("has no ports, will not start, and stop and set-rules do nothing", async () => {
    expect(await api.bridgePorts()).toEqual([]);
    await expect(api.bridgeStart(["p"], [], { change() {}, seen() {}, error() {} })).rejects.toThrow(/desktop app/);
    await api.bridgeSetRules([]);
    await api.bridgeStop();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("MIDI bridge in the desktop app", () => {
  it("lists ports, sets rules and stops through Rust", async () => {
    invoke.mockResolvedValueOnce(["IAC Bus 1"]);
    expect(await api.bridgePorts()).toEqual(["IAC Bus 1"]);
    invoke.mockResolvedValue(undefined);
    const rules = [{ channel: null, cc: 1, target: "root\\app\\x", min: 0, max: 100 }];
    await api.bridgeSetRules(rules);
    expect(invoke).toHaveBeenLastCalledWith("bridge_set_rules", { rules });
    await api.bridgeStop();
    expect(invoke).toHaveBeenLastCalledWith("bridge_stop", undefined);
  });

  it("starts, routes the three events to the handlers, and stops listening on request", async () => {
    const handlers: Record<string, (e: { payload: unknown }) => void> = {};
    const offs: ReturnType<typeof vi.fn>[] = [];
    listen.mockImplementation(async (name: string, h: (e: { payload: unknown }) => void) => { handlers[name] = h; const off = vi.fn(); offs.push(off); return off; });
    invoke.mockResolvedValue(undefined);
    const on = { change: vi.fn(), seen: vi.fn(), error: vi.fn() };
    const stop = await api.bridgeStart(["IAC"], [], on);
    expect(invoke).toHaveBeenCalledWith("bridge_start", { exclude: ["IAC"], rules: [] });
    handlers["bridge-change"]({ payload: [{ path: "a", value: 1 }] });
    handlers["bridge-midi"]({ payload: { channel: 1, cc: 2, value: 3 } });
    handlers["bridge-error"]({ payload: 42 });
    expect(on.change).toHaveBeenCalledWith([{ path: "a", value: 1 }]);
    expect(on.seen).toHaveBeenCalledWith({ channel: 1, cc: 2, value: 3 });
    expect(on.error).toHaveBeenCalledWith("42");
    stop();
    expect(offs).toHaveLength(3);
    offs.forEach((o) => expect(o).toHaveBeenCalled());
  });

  it("releases the listeners it did register when a later one cannot be set up", async () => {
    const off = vi.fn();
    listen.mockResolvedValueOnce(off).mockRejectedValueOnce(new Error("no events"));
    await expect(api.bridgeStart(["IAC"], [], { change() {}, seen() {}, error() {} })).rejects.toThrow("no events");
    expect(off).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("reports IR upload progress while it runs and stops listening afterwards", async () => {
    const handlers: Record<string, (e: { payload: unknown }) => void> = {};
    const off = vi.fn();
    listen.mockImplementation(async (name: string, h: (e: { payload: unknown }) => void) => { handlers[name] = h; return off; });
    invoke.mockImplementation(async () => { handlers["ir-progress"]({ payload: { done: 3, total: 65 } }); return []; });
    const seen: [number, number][] = [];
    await api.uploadIr(2, "IR", "irs/a.wav", (d, t) => seen.push([d, t]));
    expect(seen).toEqual([[3, 65]]);
    expect(off).toHaveBeenCalledTimes(1);
    // and when the upload fails
    invoke.mockRejectedValueOnce(new Error("refused"));
    await expect(api.uploadIr(2, "IR", "irs/a.wav", () => {})).rejects.toThrow("refused");
    expect(off).toHaveBeenCalledTimes(2);
  });

  it("reports model upload and model copy-off progress and stops listening afterwards, also on failure", async () => {
    const handlers: Record<string, (e: { payload: unknown }) => void> = {};
    const off = vi.fn();
    listen.mockImplementation(async (name: string, h: (e: { payload: unknown }) => void) => { handlers[name] = h; return off; });
    invoke.mockImplementation(async () => { handlers["ir-progress"]({ payload: { done: 1, total: 4 } }); return []; });
    const seen: [number, number][] = [];
    await api.uploadModel("root\\nam_amp", 3, "M", "models/a.nam", (d, t) => seen.push([d, t]));
    await api.downloadModel("root\\nam_amp", 3, "M", (d, t) => seen.push([d, t]));
    expect(seen).toEqual([[1, 4], [1, 4]]);
    expect(off).toHaveBeenCalledTimes(2);
    invoke.mockRejectedValueOnce(new Error("refused"));
    await expect(api.uploadModel("root\\nam_amp", 3, "M", "models/a.nam", () => {})).rejects.toThrow("refused");
    invoke.mockRejectedValueOnce(new Error("busy"));
    await expect(api.downloadModel("root\\nam_amp", 3, "M", () => {})).rejects.toThrow("busy");
    expect(off).toHaveBeenCalledTimes(4);
  });

  it("drops its listeners when Rust refuses to start", async () => {
    const off = vi.fn();
    listen.mockResolvedValue(off);
    invoke.mockRejectedValueOnce(new Error("port busy"));
    await expect(api.bridgeStart(["IAC"], [], { change() {}, seen() {}, error() {} })).rejects.toThrow("port busy");
    expect(off).toHaveBeenCalledTimes(3);
  });
});

describe("other desktop calls", () => {
  it("forwards wifi, bluetooth default and swap presets", async () => {
    invoke.mockResolvedValueOnce("CONNECTED");
    expect(await api.joinWifi("net", "password1")).toBe("CONNECTED");
    expect(invoke).toHaveBeenLastCalledWith("join_wifi", { ssid: "net", password: "password1" });
    invoke.mockResolvedValueOnce("DISCONNECTED");
    expect(await api.wifiState()).toBe("DISCONNECTED");
    invoke.mockResolvedValueOnce(true);
    expect(await api.bluetoothDefault()).toBe(true);
    invoke.mockRejectedValueOnce(new Error("no"));
    expect(await api.bluetoothDefault()).toBe(false);
    invoke.mockResolvedValueOnce([]);
    await api.swapPresets(1, 2);
    expect(invoke).toHaveBeenLastCalledWith("swap_presets", { a: 1, b: 2 });
  });
});
