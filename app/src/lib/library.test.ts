import { beforeEach, describe, expect, it } from "vitest";
import fx from "../../public/tree.json";
import { Tree } from "./model";
import { captureSnapshot } from "./snapshot";
import { MAX_ENTRIES, addToLibrary, loadLibrary, loadModelNotes, loadSetlists, newSetlist, parseBackup, parseImport, saveLibrary, saveModelNotes, saveSetlists, serializeBackup, setlistStep, type Backup } from "./library";

const snap = (name: string) => captureSnapshot(new Tree(structuredClone(fx.nodes) as never), { name });
beforeEach(() => localStorage.clear());

describe("library", () => {
  it("stores, reloads and caps snapshots", () => {
    let items = loadLibrary();
    items = addToLibrary(items, snap("A")).items;
    expect(saveLibrary(items)).toBe(true);
    expect(loadLibrary().map((e) => e.snapshot.name)).toEqual(["A"]);
    for (let i = 1; i < MAX_ENTRIES; i++) items = addToLibrary(items, snap(`P${i}`)).items;
    expect(() => addToLibrary(items, snap("one too many"))).toThrow(/holds 60/);
  });
  it("drops damaged entries instead of failing", () => {
    localStorage.setItem("stomp.library", JSON.stringify([{ id: "x", snapshot: { format: "nope" } }, 5, null]));
    expect(loadLibrary()).toEqual([]);
    localStorage.setItem("stomp.library", "{not json");
    expect(loadLibrary()).toEqual([]);
  });
});

describe("backup files", () => {
  const backup: Backup = { format: "stompstation-backup", version: 1, created: "2026-12-06T00:00:00Z", device: "PRO", firmware: "2.2.4", presets: [snap("A"), snap("B")] };
  it("round-trips and imports either file kind", () => {
    expect(parseBackup(serializeBackup(backup))).toEqual(backup);
    expect(parseImport(serializeBackup(backup)).map((s) => s.name)).toEqual(["A", "B"]);
    expect(parseImport(JSON.stringify(snap("C"))).map((s) => s.name)).toEqual(["C"]);
  });
  it("rejects bad backups", () => {
    expect(() => parseBackup("x")).toThrow(/valid JSON/);
    expect(() => parseBackup(JSON.stringify({ format: "other" }))).toThrow(/not a backup/);
    expect(() => parseBackup(JSON.stringify({ ...backup, version: 3 }))).toThrow(/version 3/);
    expect(() => parseBackup(JSON.stringify({ ...backup, presets: [{ format: "x" }] }))).toThrow(/not a preset snapshot/);
    expect(() => parseImport("nope")).toThrow(/valid JSON/);
  });
});

describe("setlists", () => {
  it("remembers per device and ignores damaged data", () => {
    const l = newSetlist("  Friday gig  ");
    l.items.push({ preset: "A", note: "capo 2", song: "Wonderwall" });
    expect(saveSetlists("PRO", { lists: [l], active: l.id })).toBe(true);
    expect(loadSetlists("PRO").lists[0]).toMatchObject({ name: "Friday gig", items: [{ preset: "A", note: "capo 2", song: "Wonderwall" }] });
    expect(loadSetlists("Other")).toEqual({ lists: [], active: null });
    localStorage.setItem("stomp.setlists.PRO", JSON.stringify({ lists: [{ id: 1 }, { id: "a", name: "n", items: [{ preset: 4 }, { preset: "ok" }] }], active: "missing" }));
    expect(loadSetlists("PRO")).toEqual({ lists: [{ id: "a", name: "n", items: [{ preset: "ok", note: "", song: "" }] }], active: null });
  });
  it("steps through a setlist, skipping presets that are gone", () => {
    const l = { id: "1", name: "x", items: ["A", "Gone", "C"].map((preset) => ({ preset, note: "", song: "" })) };
    const has = (n: string) => n !== "Gone";
    expect(setlistStep(l, "A", 1, has)).toBe("C");
    expect(setlistStep(l, "C", -1, has)).toBe("A");
    expect(setlistStep(l, "C", 1, has)).toBeNull();
    expect(setlistStep(l, "A", -1, has)).toBeNull();
    expect(setlistStep(l, "Elsewhere", 1, has)).toBe("A");
    expect(setlistStep(l, "Elsewhere", -1, has)).toBeNull();
  });
});

describe("model notes", () => {
  it("keeps tags and where a file was sent, trimmed", () => {
    expect(saveModelNotes("PRO", { a: { tags: ["clean"], note: "n", sentAs: "X" } })).toBe(true);
    expect(loadModelNotes("PRO")).toEqual({ a: { tags: ["clean"], note: "n", sentAs: "X" } });
    localStorage.setItem("stomp.modelnotes.PRO", JSON.stringify({ a: { tags: ["x".repeat(50), 3] }, b: 4 }));
    expect(loadModelNotes("PRO")).toEqual({ a: { tags: ["x".repeat(24)], note: "", sentAs: undefined } });
  });
});
