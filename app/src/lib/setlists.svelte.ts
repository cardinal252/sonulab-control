// Setlists (ordered presets with song names and notes, remembered per pedal), split out of the main store.
import { currentPreset, presetList as presetListOf } from "./model";
import type { Tree } from "./model";
import * as api from "./api";
import { parseSetlists, serializeSetlists, setlistsFileName } from "./transfer";
import { SONG_NOTE_MAX, newSetlist, saveSetlists, setlistStep, type Setlist, type SetlistState } from "./library";

/** What setlists need from the store. */
export interface SetlistHost {
  tree(): Tree | null;
  deviceName(): string;
  setNotice(text: string): void;
  selectPreset(name: string): Promise<void>;
}

export class Setlists {
  state = $state<SetlistState>({ lists: [], active: null });
  #host: SetlistHost;
  constructor(host: SetlistHost) { this.#host = host; }

  get active(): Setlist | null {
    return this.state.lists.find((l) => l.id === this.state.active) ?? null;
  }
  #save() {
    if (!saveSetlists(this.#host.deviceName(), this.state)) this.#host.setNotice("Could not remember the setlists (browser storage is full).");
  }
  #edit(f: (s: SetlistState) => SetlistState) {
    this.state = f(this.state);
    this.#save();
  }
  create(name: string): string {
    const l = newSetlist(name);
    this.#edit((s) => ({ lists: [...s.lists, l], active: s.active ?? l.id }));
    return l.id;
  }
  delete(id: string) {
    this.#edit((s) => ({ lists: s.lists.filter((l) => l.id !== id), active: s.active === id ? null : s.active }));
  }
  rename(id: string, name: string) {
    this.#edit((s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, name: name.trim().slice(0, 60) || l.name } : l)) }));
  }
  setActive(id: string | null) {
    this.#edit((s) => ({ ...s, active: id === null || s.lists.some((l) => l.id === id) ? id : s.active }));
  }
  #editItems(id: string, f: (items: Setlist["items"]) => Setlist["items"]) {
    this.#edit((s) => ({ ...s, lists: s.lists.map((l) => (l.id === id ? { ...l, items: f(l.items).slice(0, 200) } : l)) }));
  }
  add(id: string, preset: string, song = "") { this.#editItems(id, (it) => [...it, { preset, note: "", song: song.slice(0, 60) }]); }
  setSong(id: string, index: number, song: string) {
    this.#editItems(id, (it) => it.map((x, i) => (i === index ? { ...x, song: song.trim().slice(0, 60) } : x)));
  }
  remove(id: string, index: number) { this.#editItems(id, (it) => it.filter((_, i) => i !== index)); }
  move(id: string, from: number, to: number) {
    this.#editItems(id, (it) => {
      if (from < 0 || to < 0 || from >= it.length || to >= it.length) return it;
      const c = [...it];
      c.splice(to, 0, ...c.splice(from, 1));
      return c;
    });
  }
  setNote(id: string, index: number, note: string) {
    this.#editItems(id, (it) => it.map((x, i) => (i === index ? { ...x, note: note.slice(0, SONG_NOTE_MAX) } : x)));
  }
  /** Write the setlists (`ids`, or all) to a file the user chooses; resolves to where it went, or null if they cancelled. */
  async exportFile(ids?: string[]): Promise<string | null> {
    const lists = this.state.lists.filter((l) => !ids || ids.includes(l.id));
    if (!lists.length) { this.#host.setNotice("There are no setlists to export."); return null; }
    const where = await api.saveTextFile(setlistsFileName(lists.map((l) => l.name)), serializeSetlists(lists));
    if (where) this.#host.setNotice(`Saved ${lists.length} setlist${lists.length === 1 ? "" : "s"}: ${where}`);
    return where;
  }
  /** Add the setlists in a file as new ones (existing setlists are never replaced). Resolves to the ids added; throws a readable error for a bad file. */
  importText(text: string): string[] {
    const lists = parseSetlists(text);
    if (!lists.length) throw new Error("That file has no setlists.");
    this.#edit((s) => ({ lists: [...s.lists, ...lists].slice(0, 50), active: s.active }));
    const tree = this.#host.tree();
    const names = tree ? new Set(presetListOf(tree).map((p) => p.name)) : null;
    const missing = names ? new Set(lists.flatMap((l) => l.items.map((i) => i.preset)).filter((n) => !names.has(n))).size : 0;
    this.#host.setNotice(`Added ${lists.length} setlist${lists.length === 1 ? "" : "s"}.` + (missing ? ` ${missing} preset name${missing === 1 ? " is" : "s are"} not on this pedal; Live skips them.` : ""));
    return lists.map((l) => l.id);
  }
  /** Go to the next/previous song of the active setlist (skipping presets the pedal no longer has). */
  async step(dir: -1 | 1) {
    const list = this.active, tree = this.#host.tree();
    if (!list || !tree) return;
    const names = new Set(presetListOf(tree).map((p) => p.name));
    const next = setlistStep(list, currentPreset(tree), dir, (n) => names.has(n));
    if (next) await this.#host.selectPreset(next);
    else this.#host.setNotice(dir === 1 ? "That is the end of the setlist." : "That is the start of the setlist.");
  }
}
