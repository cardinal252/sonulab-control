import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("./lib/api", () => ({ inTauri: () => true }));
const confirmDiscard = vi.fn(async () => true);
vi.mock("./lib/store.svelte", () => ({ store: { confirmDiscard: (...a: unknown[]) => (confirmDiscard as any)(...a) } }));

import { updates } from "./lib/updates.svelte";

const info = { version: "0.8.0", current: "0.7.4", notes: null };

beforeEach(() => {
  invoke.mockReset();
  confirmDiscard.mockReset().mockResolvedValue(true);
  updates.available = null;
  updates.status = "";
  updates.installing = false;
  updates.downloading = false;
  updates.ready = false;
  updates.dismissed = false;
});

describe("updates", () => {
  it("records an available version", async () => {
    invoke.mockResolvedValueOnce(info);
    await updates.check();
    expect(invoke).toHaveBeenCalledWith("update_check");
    expect(updates.available).toEqual(info);
  });

  it("says when up to date, but a silent check says nothing", async () => {
    invoke.mockResolvedValue(null);
    await updates.check();
    expect(updates.status).toMatch(/latest/);
    updates.status = "";
    await updates.check(true);
    expect(updates.status).toBe("");
  });

  it("shows an error from a manual check only", async () => {
    invoke.mockRejectedValue("offline");
    await updates.check(true);
    expect(updates.status).toBe("");
    await updates.check();
    expect(updates.status).toBe("offline");
    expect(updates.checking).toBe(false);
  });

  it("asks about unsaved edits before installing, and stops if refused", async () => {
    updates.available = info;
    confirmDiscard.mockResolvedValue(false);
    await updates.install();
    expect(invoke).not.toHaveBeenCalled();
    expect(updates.installing).toBe(false);
  });

  it("installs, and recovers from a failure", async () => {
    updates.available = info;
    invoke.mockRejectedValueOnce(new Error("Update failed: bad signature"));
    await updates.install();
    expect(invoke).toHaveBeenCalledWith("update_install");
    expect(updates.status).toMatch(/bad signature/);
    expect(updates.installing).toBe(false);
  });

  it("downloads without installing, then installs from the downloaded package", async () => {
    updates.available = info;
    invoke.mockResolvedValue(undefined);
    await updates.download();
    expect(invoke).toHaveBeenCalledWith("update_download");
    expect(updates.ready).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith("update_install");
    await updates.install();
    expect(invoke).toHaveBeenCalledWith("update_install");
  });

  it("keeps the update offered and reports a failed download", async () => {
    updates.available = info;
    invoke.mockRejectedValue("Download failed: offline");
    await updates.download();
    expect(updates.ready).toBe(false);
    expect(updates.downloading).toBe(false);
    expect(updates.status).toBe("Download failed: offline");
    expect(updates.available).toEqual(info);
  });

  it("forgets a download when the check finds a different version", async () => {
    updates.available = info;
    updates.ready = true;
    invoke.mockResolvedValueOnce({ ...info, version: "0.9.0" });
    await updates.check(true);
    expect(updates.ready).toBe(false);
  });
});
