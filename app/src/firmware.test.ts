import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("./lib/api", () => ({ inTauri: () => true }));
let onProgress: ((e: { payload: { done: number; total: number } }) => void) | null = null;
const off = vi.fn();
vi.mock("@tauri-apps/api/event", () => ({ listen: async (_n: string, cb: typeof onProgress) => { onProgress = cb; return off; } }));

import { firmware } from "./lib/firmware.svelte";

beforeEach(() => {
  invoke.mockReset();
  firmware.result = null;
  firmware.for = "";
  firmware.error = "";
  firmware.checking = false;
  firmware.file = null;
  firmware.installing = false;
  firmware.installed = false;
  firmware.installNote = "";
  firmware.progress = { done: 0, total: 0 };
  onProgress = null;
  off.mockReset();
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

describe("firmware install", () => {
  it("keeps only the name and size of the chosen file, and shows a refusal as a note", async () => {
    invoke.mockResolvedValueOnce({ name: "fw.upd", size: 5981560 });
    await firmware.choose();
    expect(invoke).toHaveBeenCalledWith("firmware_choose_file");
    expect(firmware.file).toEqual({ name: "fw.upd", size: 5981560 });
    invoke.mockRejectedValueOnce("That zip has no .upd firmware file in it.");
    await firmware.choose();
    expect(firmware.file).toBeNull();
    expect(firmware.installNote).toMatch(/no \.upd/);
    invoke.mockResolvedValueOnce(null); // cancelled: nothing changes
    await firmware.choose();
    expect(firmware.file).toBeNull();
  });

  it("follows the pedal's progress and says what to do afterwards", async () => {
    firmware.file = { name: "fw.upd", size: 1000 };
    invoke.mockImplementationOnce(async () => { onProgress?.({ payload: { done: 500, total: 1000 } }); expect(firmware.progress.done).toBe(500); });
    await firmware.install();
    expect(invoke).toHaveBeenCalledWith("firmware_install");
    expect(firmware.installed).toBe(true);
    expect(firmware.installing).toBe(false);
    expect(firmware.installNote).toMatch(/switch the pedal off/i);
    expect(off).toHaveBeenCalled();
  });

  it("shows the refusal (a real pedal is blocked) and does not claim success", async () => {
    firmware.file = { name: "fw.upd", size: 1000 };
    invoke.mockRejectedValueOnce("installing firmware is only available in the simulator for now");
    await firmware.install();
    expect(firmware.installed).toBe(false);
    expect(firmware.installNote).toMatch(/simulator/);
    expect(firmware.installing).toBe(false);
  });

  it("does nothing without a chosen file", async () => {
    await firmware.install();
    expect(invoke).not.toHaveBeenCalled();
  });
});
