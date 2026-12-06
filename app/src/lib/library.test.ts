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
    expect(setlistStep(l, "Elsewhere", -1, has)).toBe("C"); // outside the list: back goes to the last song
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

describe("stored data that is damaged or odd", () => {
  beforeEach(() => localStorage.clear());
  it("the library survives garbage, drops entries it cannot read and trims long fields", () => {
    localStorage.setItem("stomp.library", "not json");
    expect(loadLibrary()).toEqual([]);
    localStorage.setItem("stomp.library", JSON.stringify({ not: "a list" }));
    expect(loadLibrary()).toEqual([]);
    const sn = snap("Keep");
    localStorage.setItem("stomp.library", JSON.stringify([{ id: 5 }, { id: "bad", snapshot: { nope: 1 } }, { id: "ok", snapshot: sn, note: "n".repeat(900) }, { id: "ok2", snapshot: sn, note: 7, added: 3 }]));
    const got = loadLibrary();
    expect(got.map((e) => e.id)).toEqual(["ok", "ok2"]);
    expect(got[0].note).toHaveLength(500);
    expect(got[1]).toMatchObject({ note: "", added: "" });
    expect(() => addToLibrary(Array.from({ length: MAX_ENTRIES }, () => got[0]), sn)).toThrow(/holds/);
  });
  it("setlists and model notes survive garbage, bad items and a stale active id", () => {
    localStorage.setItem("stomp.setlists.D", "{{");
    expect(loadSetlists("D")).toEqual({ lists: [], active: null });
    localStorage.setItem("stomp.setlists.D", JSON.stringify({ lists: [{ id: "a", name: "A", items: [{ preset: "P", note: 4, song: 9 }, { nope: 1 }] }, { id: 3 }], active: "gone" }));
    const s = loadSetlists("D");
    expect(s.lists).toHaveLength(1);
    expect(s.lists[0].items).toEqual([{ preset: "P", note: "", song: "" }]);
    expect(s.active).toBeNull();
    expect(newSetlist("   ").name).toBe("Setlist");
    localStorage.setItem("stomp.modelnotes.D", "x");
    expect(loadModelNotes("D")).toEqual({});
    localStorage.setItem("stomp.modelnotes.D", JSON.stringify({ a: null, b: "s", c: { tags: "no", note: 1 }, d: { tags: ["t", 5], note: "n", sentAs: "S" } }));
    const m = loadModelNotes("D");
    expect(Object.keys(m).sort()).toEqual(["c", "d"]);
    expect(m.c).toMatchObject({ tags: [], note: "" });
    expect(m.d).toMatchObject({ tags: ["t"], sentAs: "S" });
  });
  it("setlistStep walks both ways, skips missing presets and stops at the ends", () => {
    const l = { id: "x", name: "x", items: ["A", "B", "C"].map((preset) => ({ preset, note: "", song: "" })) };
    const has = (n: string) => n !== "B";
    expect(setlistStep(l, "A", 1, has)).toBe("C");
    expect(setlistStep(l, "C", -1, has)).toBe("A");
    expect(setlistStep(l, "C", 1, has)).toBeNull();
    expect(setlistStep(l, "other", 1, has)).toBe("A");
    expect(setlistStep(l, "other", -1, has)).toBe("C");
  });
});
