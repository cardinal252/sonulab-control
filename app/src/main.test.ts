import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mount = vi.fn(() => ({}));
vi.mock("svelte", async (orig) => ({ ...(await orig<typeof import("svelte")>()), mount: (...a: unknown[]) => (mount as any)(...a) }));
vi.mock("./App.svelte", () => ({ default: {} }));
const setDiagnostics = vi.fn(async () => {});
vi.mock("./lib/api", () => ({ setDiagnostics: (...a: unknown[]) => (setDiagnostics as any)(...a) }));

beforeEach(() => {
  vi.resetModules();
  mount.mockClear(); setDiagnostics.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div><div id="boot"></div>';
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { f(); return 1; });
});
afterEach(() => vi.unstubAllGlobals());

describe("main", () => {
  it("mounts the app and removes the boot screen", async () => {
    await import("./main");
    expect(mount).toHaveBeenCalledOnce();
    expect(document.getElementById("boot")).toBeNull();
    expect(setDiagnostics).not.toHaveBeenCalled();
  });
  it("switches diagnostics on at start when it was left on, even if that fails", async () => {
    localStorage.setItem("stomp.diagnostics", "on");
    setDiagnostics.mockRejectedValue(new Error("no"));
    await import("./main");
    expect(setDiagnostics).toHaveBeenCalledWith(true);
    expect(mount).toHaveBeenCalledOnce();
  });
});
