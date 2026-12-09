// The command palette's items and filter. Pure apart from reading the store; running an item calls the same store methods as the buttons.
import { store } from "./store.svelte";
import { chainSlots, currentPreset, isBlockOn, presetList } from "./model";
import { blockName } from "./blocks";
import { librarySheet } from "./librarysheet.svelte";
import { models } from "./models.svelte";
import { t } from "./i18n.svelte";

export type PaletteGroup = "actions" | "blocks" | "presets";
export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  label: string;
  /** Small text at the right: a block's on/off, the current preset. */
  hint?: string;
  /** Why the item cannot run right now; it is still listed. */
  disabled?: string;
  run: () => void;
}

export function paletteItems(): PaletteItem[] {
  const tree = store.tree;
  if (!tree) return [];
  const locked = store.editing ? undefined : t("chrome.palette.locked");
  const nothing = t("chrome.palette.nothing");
  const write = (can: boolean) => locked ?? (can ? undefined : nothing);
  const act = (id: string, key: Parameters<typeof t>[0], run: () => void, disabled?: string): PaletteItem => ({ id, group: "actions", label: t(key), run, disabled });
  const items: PaletteItem[] = [
    act("undo", "chrome.palette.a.undo", () => void store.undo(), write(store.canUndo)),
    act("redo", "chrome.palette.a.redo", () => void store.redo(), write(store.canRedo)),
    act("save", "chrome.palette.a.save", () => void store.savePreset(), write(store.canSave)),
    act("compare", "chrome.palette.a.compare", () => void store.toggleCompare(), locked),
    act("tap", "chrome.palette.a.tap", () => store.tapTempo(), locked),
    act("tuner", "chrome.palette.a.tuner", () => store.openTuner()),
    act("live", "chrome.palette.a.live", () => store.enterLive()),
    act("settings", "chrome.palette.a.settings", () => store.openSettings()),
    act("models", "chrome.palette.a.models", () => void models.show("library")),
    act("library", "chrome.palette.a.library", () => librarySheet.show()),
  ];
  for (const s of chainSlots(tree)) {
    if (!s.path) continue;
    const path = s.path;
    const on = isBlockOn(tree, path);
    items.push({ id: `block:${path}`, group: "blocks", label: blockName(tree, path), hint: on === null ? undefined : t(on ? "chrome.palette.on" : "chrome.palette.off"), run: () => store.select(path) });
  }
  const cur = currentPreset(tree);
  for (const p of presetList(tree)) {
    items.push({ id: `preset:${p.index}`, group: "presets", label: p.name, hint: p.name === cur ? "●" : undefined, run: () => void store.selectPreset(p.name) });
  }
  return items;
}

/** Every word typed must appear in the label; labels starting with the first word come first. Empty query lists everything. */
export function filterItems(items: PaletteItem[], query: string): PaletteItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const hits = items.filter((i) => words.every((w) => i.label.toLowerCase().includes(w)));
  const rank = (i: PaletteItem) => (i.label.toLowerCase().startsWith(words[0]) ? 0 : 1);
  return hits.map((i, n) => ({ i, n })).sort((a, b) => rank(a.i) - rank(b.i) || a.n - b.n).map((x) => x.i);
}
