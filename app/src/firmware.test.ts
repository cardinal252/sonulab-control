import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("./lib/api", () => ({ inTauri: () => true }));

import { firmware } from "./lib/firmware.svelte";

beforeEach(() => {
  invoke.mockReset();
  firmware.result = null;
  firmware.for = "";
  firmware.error = "";
  firmware.checking = false;
});

describe("firmware check", () => {
  it("asks the backend with the pedal's version and words a newer result", async () => {
    invoke.mockResolvedValueOnce({ state: "newer", latest: "2.5.3", url: "https://sonulab.com/x.zip" });
    await firmware.check("2.2.4");
    expect(invoke).toHaveBeenCalledWith("firmware_check", { current: "2.2.4" });
    expect(firmware.line("2.2.4")).toBe("Firmware 2.5.3 is available");
  });

  it("tells the backend when the unit is a Core", async () => {
    invoke.mockResolvedValueOnce({ state: "upToDate", latest: "1.1.2" });
    await firmware.check("1.1.2", false, true);
    expect(invoke).toHaveBeenCalledWith("firmware_check", { current: "1.1.2", core: true });
  });

  it("does not show a result against a different pedal version", async () => {
    invoke.mockResolvedValueOnce({ state: "upToDate", latest: "2.5.3" });
    await firmware.check("2.5.3");
    expect(firmware.line("2.5.3")).toMatch(/Up to date/);
    expect(firmware.resultFor("2.2.4")).toBeNull();
    expect(firmware.line("2.2.4")).toMatch(/Not checked/);
  });

  it("does nothing without a pedal version", async () => {
    await firmware.check("");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows an error from a manual check only", async () => {
    invoke.mockRejectedValue("Could not reach the vendor's firmware page: offline");
    await firmware.check("2.5.3", true);
    expect(firmware.error).toBe("");
    await firmware.check("2.5.3");
    expect(firmware.line("2.5.3")).toMatch(/Could not reach/);
    expect(firmware.checking).toBe(false);
  });

  it("an unreadable list is never worded as up to date", async () => {
    invoke.mockResolvedValueOnce({ state: "unknown" });
    await firmware.check("2.5.3");
    expect(firmware.line("2.5.3")).toMatch(/Could not read/);
  });
});
