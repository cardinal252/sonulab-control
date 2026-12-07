// Setlists (ordered presets with song names and notes, remembered per pedal), split out of the main store.
import { currentPreset, presetList as presetListOf } from "./model";
import type { Tree } from "./model";
import * as api from "./api";
import { parseSetlistsWithPdfs, serializeSetlists, setlistsFileName, SETLIST_MAX_BYTES, type IncomingPdf } from "./transfer";
import { deletePdf, pdfProblem, pdfToBase64, putPdf } from "./pdfstore";
import { SONG_NOTE_MAX, newSetlist, saveSetlists, setlistStep, type Setlist, type SetlistItem, type SetlistState } from "./library";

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
    for (const i of this.state.lists.find((l) => l.id === id)?.items ?? []) if (i.pdf) void deletePdf(i.pdf.id);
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
  remove(id: string, index: number) {
    const pdf = this.state.lists.find((l) => l.id === id)?.items[index]?.pdf;
    if (pdf) void deletePdf(pdf.id);
    this.#editItems(id, (it) => it.filter((_, i) => i !== index));
  }
  /** Attach a PDF (chart, lyrics) to a song, replacing any already there. Returns whether it was kept. */
  async attachPdf(id: string, index: number, file: File): Promise<boolean> {
    const problem = await pdfProblem(file);
    if (problem) { this.#host.setNotice(problem); return false; }
    const key = await putPdf(file);
    if (!key) { this.#host.setNotice("Could not keep that PDF (device storage is unavailable or full)."); return false; }
    const old = this.state.lists.find((l) => l.id === id)?.items[index]?.pdf;
    this.#editItems(id, (it) => it.map((x, i) => (i === index ? { ...x, pdf: { id: key, name: file.name.slice(0, 120), size: file.size } } : x)));
    if (old) void deletePdf(old.id);
    return true;
  }
  removePdf(id: string, index: number) {
    const old = this.state.lists.find((l) => l.id === id)?.items[index]?.pdf;
    if (!old) return;
    void deletePdf(old.id);
    this.#editItems(id, (it) => it.map((x, i) => { if (i !== index) return x; const { pdf: _, ...rest } = x; return rest; }));
  }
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
  /** The PDFs of these songs as base64 (by PDF id), as many as fit under the file size limit; `left` counts the ones that did not. */
  async collectPdfs(lists: Setlist[], budget = SETLIST_MAX_BYTES * 0.8): Promise<{ pdfs: Map<string, string>; left: number }> {
    const pdfs = new Map<string, string>();
    let used = 0, left = 0;
    for (const i of lists.flatMap((l) => l.items)) {
      if (!i.pdf || pdfs.has(i.pdf.id)) continue;
      const b64 = await pdfToBase64(i.pdf.id);
      if (b64 && used + b64.length <= budget) { pdfs.set(i.pdf.id, b64); used += b64.length; } else left++;
    }
    return { pdfs, left };
  }
  /** Set the lists to `lists` (a portable-backup restore: the old ones plus new ones) and keep the PDFs the new songs carried. */
  restoreLists(lists: Setlist[], pdfs: Map<SetlistItem, IncomingPdf>) {
    this.#edit((s) => ({ ...s, lists: lists.slice(0, 50) }));
    if (pdfs.size) void this.#storeImportedPdfs(lists, pdfs);
  }
  /** Write the setlists (`ids`, or all) to a file the user chooses; resolves to where it went, or null if they cancelled. */
  async exportFile(ids?: string[]): Promise<string | null> {
    const lists = this.state.lists.filter((l) => !ids || ids.includes(l.id));
    if (!lists.length) { this.#host.setNotice("There are no setlists to export."); return null; }
    // PDFs travel inside the file (base64), as many as fit under the size limit.
    const { pdfs, left } = await this.collectPdfs(lists);
    const where = await api.saveTextFile(setlistsFileName(lists.map((l) => l.name)), serializeSetlists(lists, pdfs));
    if (where) this.#host.setNotice(`Saved ${lists.length} setlist${lists.length === 1 ? "" : "s"}: ${where}` + (left ? ` (${left} PDF${left === 1 ? " was" : "s were"} left out: missing or too large for one file)` : ""));
    return where;
  }
  /** Add the setlists in a file as new ones (existing setlists are never replaced). Resolves to the ids added; throws a readable error for a bad file. */
  importText(text: string): string[] {
    const { lists, pdfs } = parseSetlistsWithPdfs(text);
    if (!lists.length) throw new Error("That file has no setlists.");
    this.#edit((s) => ({ lists: [...s.lists, ...lists].slice(0, 50), active: s.active }));
    const tree = this.#host.tree();
    const names = tree ? new Set(presetListOf(tree).map((p) => p.name)) : null;
    const missing = names ? new Set(lists.flatMap((l) => l.items.map((i) => i.preset)).filter((n) => !names.has(n))).size : 0;
    this.#host.setNotice(`Added ${lists.length} setlist${lists.length === 1 ? "" : "s"}.` + (missing ? ` ${missing} preset name${missing === 1 ? " is" : "s are"} not on this pedal; Live skips them.` : ""));
    if (pdfs.size) void this.#storeImportedPdfs(lists, pdfs);
    return lists.map((l) => l.id);
  }
  /** Keep the PDFs a setlist file carried and attach them to the imported songs (in the background; songs show without them until then). */
  async #storeImportedPdfs(lists: Setlist[], pdfs: Map<SetlistItem, IncomingPdf>) {
    let failed = 0;
    for (const l of lists) {
      for (const [index, item] of l.items.entries()) {
        const p = pdfs.get(item);
        if (!p) continue;
        const blob = new Blob([p.bytes as BlobPart], { type: "application/pdf" });
        const key = !(await pdfProblem(blob)) ? await putPdf(blob) : null;
        if (!key) { failed++; continue; }
        this.#editItems(l.id, (it) => it.map((x, i) => (i === index && x.preset === item.preset ? { ...x, pdf: { id: key, name: p.name, size: blob.size } } : x)));
      }
    }
    if (failed) this.#host.setNotice(`${failed} PDF${failed === 1 ? " in that file was" : "s in that file were"} not kept (not a PDF, or device storage is full).`);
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
