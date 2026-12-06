import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import { store } from "./store.svelte";
import { parseChain } from "./chain";
import { currentPreset, presetList } from "./model";

const DELAY = "root\\app\\delay";
const DELAY_MIX = `${DELAY}\\mix`;
const val = (p: string) => store.tree!.get(p)!.value;
const settle = async (p?: Promise<unknown>) => { for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(100); return p; };

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  store.templates = [];
});
afterEach(async () => {
  await store.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("effect templates", () => {
  it("keeps a delay, recalls it onto the same block after it changed, as one undo step", async () => {
    store.setValue(DELAY_MIX, 42); await settle();
    const e = store.saveTemplate(DELAY, "Slapback")!;
    expect(e.template.name).toBe("Slapback");
    expect(store.templates).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("stomp.templates")!)).toHaveLength(1);
    store.setValue(DELAY_MIX, 5); await settle();
    const before = store.canUndo;
    await settle(store.recallTemplate(e, DELAY));
    expect(val(DELAY_MIX)).toBe(42);
    expect(store.dirty).toBe(true);
    expect(before).toBe(true);
    await settle(store.undo());
    expect(val(DELAY_MIX)).toBe(5);
  });

  it("recalls in another preset (the template outlives the preset switch)", async () => {
    store.setValue(DELAY_MIX, 42); await settle();
    const e = store.saveTemplate(DELAY, "Slapback")!;
    await settle(store.savePreset());
    const other = presetList(store.tree!).map((p) => p.name).find((n) => n && n !== currentPreset(store.tree!))!;
    await settle(store.selectPreset(other));
    expect(currentPreset(store.tree!)).toBe(other);
    await settle(store.recallTemplate(e, DELAY));
    expect(val(DELAY_MIX)).toBe(42);
    expect(store.templates).toHaveLength(1);
  });

  it("places a free block of its kind in the chain and recalls onto it", async () => {
    const t = store.tree!;
    const free = parseChain(t)!.slots.findIndex((s, i) => !s && !parseChain(t)!.fixed[i]);
    t.get(`${DELAY}\\${"mix"}`)!.value = 44;
    const e = store.saveTemplate(DELAY, "Echo")!;
    const had = new Set(parseChain(t)!.slots);
    if (had.has("root\\app\\delay2")) return; // the fixture already has a second delay: nothing to place
    await settle(store.placeTemplate(e, free));
    const added = parseChain(store.tree!)!.slots.find((p) => p && !had.has(p));
    expect(added).toBe("root\\app\\delay2");
    expect(val(`${added}\\mix`)).toBe(44);
  });

  it("refuses to recall while editing is locked, and the wrong kind of block", async () => {
    const e = store.saveTemplate(DELAY, "A")!;
    store.setEditing(false);
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    store.setEditing(true);
    expect(await store.recallTemplate(e, "root\\app\\reverb")).toBe(false);
    expect(store.notice).toMatch(/not a/);
  });

  it("is simulator only on a pedal", async () => {
    const e = store.saveTemplate(DELAY, "A")!;
    (store as unknown as { source: string }).source = "usb";
    expect(store.templateBlocked()).toMatch(/simulator only/);
    expect(await store.recallTemplate(e, DELAY)).toBe(false);
    (store as unknown as { source: string }).source = "sim";
  });

  it("names, renames, imports and deletes", () => {
    const a = store.saveTemplate(DELAY, "Echo")!;
    const b = store.saveTemplate(DELAY, "echo")!;
    expect(b.template.name).toBe("echo 2");
    store.renameTemplate(a.id, "  Dotted  ");
    expect(store.templates.find((t) => t.id === a.id)!.template.name).toBe("Dotted");
    expect(store.addTemplates([a.template])).toBe(1);
    store.deleteTemplate(a.id);
    expect(store.templates.some((t) => t.id === a.id)).toBe(false);
  });
});
