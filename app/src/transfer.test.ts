// Export and import of MIDI bridge rules and setlists (files that move a setup between devices).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../public/tree.json";
import * as api from "./lib/api";
import { store } from "./lib/store.svelte";
import { mergeBridgeRules, parseBridgeRules, parseSetlists, parseSetlistsWithPdfs, serializeBridgeRules, serializeSetlists } from "./lib/transfer";
import type { BridgeRule } from "./lib/prefs";

const rule = (o: Partial<BridgeRule> = {}): BridgeRule => ({ channel: null, cc: 1, target: "root\\app\\reverb\\mix", min: 0, max: 100, ...o });

describe("bridge rules file", () => {
  it("round-trips and leaves the port out", () => {
    const text = serializeBridgeRules([rule(), rule({ channel: 3, cc: 7, min: 10, max: 60 })]);
    expect(text).not.toMatch(/port/i);
    expect(parseBridgeRules(text)).toEqual([rule(), rule({ channel: 3, cc: 7, min: 10, max: 60 })]);
  });
  it("drops bad rules, clamps ranges and ignores unknown fields", () => {
    const text = JSON.stringify({ format: "stompstation-bridge-rules", version: 1, rules: [
      { channel: 99, cc: 5, target: "a", min: -20, max: 500, extra: "x" }, { cc: 300, target: "a", min: 0, max: 1 }, { cc: 1, target: 5, min: 0, max: 1 }, null,
    ] });
    expect(parseBridgeRules(text)).toEqual([{ channel: null, cc: 5, target: "a", min: 0, max: 100 }]);
  });
  it("refuses other files and newer versions with a readable message", () => {
    expect(() => parseBridgeRules("not json")).toThrow(/not a MIDI bridge rules file/);
    expect(() => parseBridgeRules(JSON.stringify({ format: "stompstation-setlists", version: 1 }))).toThrow(/not a MIDI bridge rules file/);
    expect(() => parseBridgeRules(JSON.stringify({ format: "stompstation-bridge-rules", version: 2, rules: [] }))).toThrow(/newer version/);
  });
  it("merges after the existing rules without duplicating", () => {
    const m = mergeBridgeRules([rule()], [rule(), rule({ cc: 2 })]);
    expect(m.added).toBe(1);
    expect(m.rules.map((r) => r.cc)).toEqual([1, 2]);
  });
});

describe("setlist file", () => {
  it("round-trips songs and notes with fresh ids", () => {
    const a = { id: "x1", name: "Gig", items: [{ preset: "Clean", song: "Intro", note: "capo 2" }] };
    const [b] = parseSetlists(serializeSetlists([a]));
    expect(b.id).not.toBe("x1");
    expect({ ...b, id: "" }).toEqual({ ...a, id: "" });
  });
  it("carries a song's PDF inside the file and reads it back", () => {
    const a = { id: "x1", name: "Gig", items: [{ preset: "Clean", song: "", note: "", pdf: { id: "k", name: "chart.pdf", size: 8 } }] };
    const text = serializeSetlists([a], new Map([["k", btoa("%PDF-1.4")]]));
    const { lists, pdfs } = parseSetlistsWithPdfs(text);
    const got = pdfs.get(lists[0].items[0])!;
    expect(got.name).toBe("chart.pdf");
    expect(new TextDecoder().decode(got.bytes)).toBe("%PDF-1.4");
    expect(lists[0].items[0].pdf).toBeUndefined();
  });
  it("ignores a PDF that is not valid base64 and leaves the song", () => {
    const text = JSON.stringify({ format: "stompstation-setlists", version: 1, setlists: [{ name: "n", items: [{ preset: "A", pdf: { name: "x.pdf", data: "not base64!!" } }] }] });
    const { lists, pdfs } = parseSetlistsWithPdfs(text);
    expect(lists[0].items).toHaveLength(1);
    expect(pdfs.size).toBe(0);
  });
  it("skips malformed lists and songs", () => {
    const text = JSON.stringify({ format: "stompstation-setlists", version: 1, setlists: [{ name: "ok", items: [{ preset: "A" }, { preset: 3 }, {}] }, { name: 4, items: [] }, { name: "no items" }] });
    const lists = parseSetlists(text);
    expect(lists.map((l) => [l.name, l.items.length])).toEqual([["ok", 1]]);
  });
});

describe("store import and export", () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
    await store.connect("sim");
    store.bridgeRules = [];
  });
  afterEach(async () => { await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

  it("exports bridge rules through the save dialog and imports them back", async () => {
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("rules.json");
    await store.setBridgeRules([rule({ cc: 11 })]);
    await store.exportBridgeRules();
    const text = save.mock.calls[0][1];
    await store.setBridgeRules([]);
    expect(await store.importBridgeRules(text)).toBe(1);
    expect(store.bridgeRules.map((r) => r.cc)).toEqual([11]);
    expect(JSON.parse(localStorage.getItem("stomp.bridge")!).rules).toHaveLength(1);
  });
  it("does not export an empty rule list", async () => {
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("x");
    await store.exportBridgeRules();
    expect(save).not.toHaveBeenCalled();
  });
  it("imports setlists as new ones and keeps the active one", async () => {
    const id = store.createSetlist("Mine");
    store.setActiveSetlist(id);
    const added = store.importSetlists(serializeSetlists([{ id: "q", name: "Theirs", items: [{ preset: "Nope", song: "", note: "" }] }]));
    expect(added).toHaveLength(1);
    expect(store.setlists.lists.map((l) => l.name)).toEqual(["Mine", "Theirs"]);
    expect(store.setlists.active).toBe(id);
    expect(store.notice).toMatch(/not on this pedal/);
  });
  it("rejects a bad setlist file without changing anything", () => {
    expect(() => store.importSetlists("{}")).toThrow(/not a setlist file/);
    expect(store.setlists.lists).toHaveLength(0);
  });
});

describe("bridge rule kinds", () => {
  const base = { channel: null, cc: 5, target: "root\\app\\reverb\\mix", min: 0, max: 100 };
  it("writes a kind only when it is not a plain control change, so older files are unchanged", () => {
    const out = JSON.parse(serializeBridgeRules([{ ...base }, { ...base, kind: "cc" }, { ...base, kind: "note" }]));
    expect(out.rules.map((r: { kind?: string }) => r.kind)).toEqual([undefined, undefined, "note"]);
  });
  it("reads a kind back, drops an unknown one, and refuses a 14-bit controller above 31", () => {
    const file = (rules: object[]) => JSON.stringify({ format: "stompstation-bridge-rules", version: 1, rules });
    const got = parseBridgeRules(file([{ ...base, kind: "pitchbend" }, { ...base, kind: "sysex" }, { ...base, cc: 40, kind: "cc14" }, { ...base, cc: 4, kind: "cc14" }]));
    expect(got.map((r) => [r.kind, r.cc])).toEqual([["pitchbend", 5], [undefined, 5], ["cc14", 4]]);
  });
  it("does not merge a note rule into a control change rule with the same number", () => {
    const { rules, added } = mergeBridgeRules([{ ...base }], [{ ...base, kind: "note" }, { ...base, kind: "cc" }]);
    expect(added).toBe(1);
    expect(rules[1].kind).toBe("note");
  });
});
