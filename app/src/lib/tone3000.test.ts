// TONE3000 access: the desktop path forwards to Rust commands (mocked here), the browser path is the in-memory demo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import * as t3k from "./tone3000";

const setTauri = (on: boolean) => {
  if (on) (window as any).__TAURI_INTERNALS__ = {};
  else delete (window as any).__TAURI_INTERNALS__;
};
beforeEach(() => { invoke.mockReset(); t3k.resetDemo(); });
afterEach(() => { setTauri(false); vi.restoreAllMocks(); });

describe("helpers", () => {
  it("formats sizes, names and labels", () => {
    expect(t3k.fmtBytes(10)).toBe("10 B");
    expect(t3k.fmtBytes(2048)).toBe("2 KB");
    expect(t3k.formatLabel("aida-x")).toBe("AIDA-X");
    expect(t3k.formatLabel("ir")).toBe("IR");
    expect(t3k.gearLabel("unknown-gear")).toBe("unknown-gear");
    expect(t3k.licenseLabel("weird")).toBe("weird");
    expect(t3k.licenseLabel(undefined)).toBe("");
  });
  it("pedalName keeps printable ASCII, collapses spaces and cuts at 32 characters", () => {
    expect(t3k.pedalName("  Café   Crunch  ")).toBe("Cafe Crunch");
    expect(t3k.pedalName("日本")).toBe("");
    const long = t3k.pedalName("a".repeat(31) + " " + "b".repeat(10));
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long.endsWith(" ")).toBe(false);
  });
});

describe("desktop app: forwards to the Rust commands", () => {
  beforeEach(() => setTauri(true));

  it("maps the status, hiding a user without a name", async () => {
    invoke.mockResolvedValueOnce({ configured: true, signed_in: true, user: { username: "amy", display_name: null, avatar_url: null, url: null }, library_dir: "/lib" });
    expect(await t3k.status()).toEqual({ configured: true, signedIn: true, user: { username: "amy", display_name: null, avatar_url: null, url: null }, libraryDir: "/lib" });
    invoke.mockResolvedValueOnce({ configured: false, signed_in: false, user: { username: null, display_name: null, avatar_url: null, url: null }, library_dir: "/x" });
    expect((await t3k.status()).user).toBeNull();
    invoke.mockResolvedValueOnce({ configured: false, signed_in: false, user: null, library_dir: "/x" });
    expect((await t3k.status()).user).toBeNull();
    expect(invoke).toHaveBeenCalledWith("tone3000_status", undefined);
  });

  it("sends every other command with its arguments", async () => {
    invoke.mockResolvedValue(undefined);
    await t3k.signIn({ select: true, format: "nam", architecture: "1" });
    expect(invoke).toHaveBeenLastCalledWith("tone3000_sign_in", { opts: { select: true, format: "nam", architecture: "1" } });
    await t3k.cancelSignIn();
    expect(invoke).toHaveBeenLastCalledWith("tone3000_cancel_sign_in", undefined);
    await t3k.signOut();
    expect(invoke).toHaveBeenLastCalledWith("tone3000_sign_out", undefined);
    await t3k.tones("created", "plexi", 2);
    expect(invoke).toHaveBeenLastCalledWith("tone3000_tones", { tab: "created", query: "plexi", format: null, page: 2 });
    await t3k.tone(7);
    expect(invoke).toHaveBeenLastCalledWith("tone3000_tone", { toneId: 7 });
    await t3k.download(7, 9);
    expect(invoke).toHaveBeenLastCalledWith("tone3000_download", { toneId: 7, modelId: 9 });
    await t3k.library();
    expect(invoke).toHaveBeenLastCalledWith("tone3000_library", undefined);
    await t3k.deleteLibraryItem("models/a.nam");
    expect(invoke).toHaveBeenLastCalledWith("tone3000_library_delete", { id: "models/a.nam" });
    await t3k.openLibraryFolder();
    expect(invoke).toHaveBeenLastCalledWith("tone3000_open_library", undefined);
    await t3k.openUrl("https://www.tone3000.com/");
    expect(invoke).toHaveBeenLastCalledWith("tone3000_open_url", { url: "https://www.tone3000.com/" });
  });

  it("passes a failure from Rust on", async () => {
    invoke.mockRejectedValueOnce(new Error("offline"));
    await expect(t3k.tones("favorites", "", 1)).rejects.toThrow("offline");
  });
});

describe("browser demo", () => {
  it("signs in and out, with and without picking a tone", async () => {
    expect((await t3k.status()).signedIn).toBe(false);
    expect((await t3k.status()).user).toBeNull();
    expect(await t3k.signIn({ select: false })).toBeNull();
    expect((await t3k.status()).user?.username).toBe("demo");
    const sel = await t3k.signIn({ select: true });
    expect(sel?.tone.id).toBe(1);
    await t3k.cancelSignIn();
    await t3k.signOut();
    expect((await t3k.status()).signedIn).toBe(false);
  });

  it("lists by tab and search, and 'downloaded' shows everything", async () => {
    expect((await t3k.tones("favorites", "", 1)).data.map((t) => t.id)).toEqual([1, 2]);
    expect((await t3k.tones("created", "", 1)).data.map((t) => t.id)).toEqual([3]);
    expect((await t3k.tones("downloaded", "  NOPE ", 1)).total).toBe(0);
    expect((await t3k.tones("downloaded", " TUBE ", 1)).data.map((t) => t.id)).toEqual([2]);
  });

  it("opens a tone, and rejects an unknown one", async () => {
    expect((await t3k.tone(2)).models).toHaveLength(1);
    await expect(t3k.tone(99)).rejects.toThrow(/private or deleted/);
  });

  it("downloads an NAM model and an IR into the library, replacing a repeat, and can delete", async () => {
    const nam = await t3k.download(1, 11);
    expect(nam).toMatchObject({ kind: "models", meta: { creator: "demo", architecture: "1" } });
    expect(nam.file.endsWith(".nam")).toBe(true);
    const ir = await t3k.download(3, 31);
    expect(ir).toMatchObject({ kind: "irs", meta: { architecture: null } });
    expect(ir.file.endsWith(".wav")).toBe(true);
    await t3k.download(1, 11);
    expect(await t3k.library()).toHaveLength(2);
    await t3k.deleteLibraryItem(nam.id);
    expect((await t3k.library()).map((i) => i.id)).toEqual([ir.id]);
  });

  it("refuses a model that is not part of the tone, or an unknown tone", async () => {
    await expect(t3k.download(1, 21)).rejects.toThrow(/not part of this tone/);
    await expect(t3k.download(42, 1)).rejects.toThrow(/not part of this tone/);
  });

  it("opens links in a new window, and the folder is a no-op", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await t3k.openUrl("https://www.tone3000.com/tones/1");
    expect(open).toHaveBeenCalledWith("https://www.tone3000.com/tones/1", "_blank", "noopener,noreferrer");
    await t3k.openLibraryFolder();
    expect(invoke).not.toHaveBeenCalled();
  });
});
