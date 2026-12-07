// Effect templates: one block's settings, recalled onto the same kind of block or placed as a new one. Split out of the
// main store; the recall itself goes through UndoCompare's checked writes.
import { PICKER, blockName, type PickerEntry } from "./blocks";
import { addTemplate, blockKind, captureTemplate, loadTemplates, saveTemplates, serializeTemplate, templateFileName, uniqueTemplateName, MAX_TEMPLATES, type BlockTemplate, type TemplateEntry } from "./blockTemplate";
import { parseChain } from "./chain";
import { hardwareBlock } from "./policy";
import * as api from "./api";
import type { Source } from "./api";
import type { Tree } from "./model";

/** What templates need from the store. */
export interface TemplateHost {
  tree(): Tree | null;
  version(): string;
  source(): Source | null;
  editing(): boolean;
  setNotice(text: string): void;
  requireEditing(what: string): boolean;
  addBlock(slot: number, entry: PickerEntry, wire?: number): Promise<boolean>;
  recall(entry: TemplateEntry, target: string): Promise<boolean>;
}

export class Templates {
  entries = $state<TemplateEntry[]>(loadTemplates());
  error = $state("");
  readonly limit = MAX_TEMPLATES;
  #host: TemplateHost;
  constructor(host: TemplateHost) { this.#host = host; }

  #persist(): boolean {
    const ok = saveTemplates(this.entries);
    this.error = ok ? "" : "The browser could not store the templates (storage is full). Export some to files and delete them here.";
    return ok;
  }
  /** Keep the settings of the block at `path` (power switch left out unless `includePower`). Resolves to the entry, or null with `error` set. */
  save(path: string, name: string, includePower = false): TemplateEntry | null {
    const tree = this.#host.tree();
    this.error = "";
    if (!tree) return null;
    try {
      const kind = blockKind(tree, path);
      if (!kind) throw new Error("That is not an effect block.");
      const t = captureTemplate(tree, path, { name: uniqueTemplateName(this.entries, kind, name || blockName(tree, path)), includePower, firmware: this.#host.version() });
      const r = addTemplate(this.entries, t);
      const prev = this.entries;
      this.entries = r.items;
      if (!this.#persist()) { this.entries = prev; return null; }
      this.#host.setNotice(`Saved effect template “${t.name}”.`);
      return r.entry;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      return null;
    }
  }
  /** Add templates read from files; returns how many were added (a full store stops with `error`). */
  add(items: BlockTemplate[]): number {
    this.error = "";
    let list = this.entries, n = 0;
    try {
      for (const t of items) { list = addTemplate(list, { ...t, name: uniqueTemplateName(list, t.kind, t.name) }).items; n++; }
    } catch (e) { this.error = e instanceof Error ? e.message : String(e); }
    const err = this.error;
    if (n) {
      const prev = this.entries;
      this.entries = list;
      if (!this.#persist()) { this.entries = prev; return 0; }
    }
    this.error = err;
    return n;
  }
  /** Replace the whole list and keep it (a portable-backup restore); false, with the old list back, when storage refused. */
  replaceEntries(items: TemplateEntry[]): boolean {
    const prev = this.entries;
    this.entries = items;
    if (this.#persist()) return true;
    this.entries = prev;
    return false;
  }
  delete(id: string) {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.#persist();
  }
  rename(id: string, name: string) {
    const n = name.trim().slice(0, 32);
    if (!n) return;
    this.entries = this.entries.map((e) => (e.id === id ? { ...e, template: { ...e.template, name: n } } : e));
    this.#persist();
  }
  async export(t: BlockTemplate): Promise<string | null> {
    const where = await api.saveTextFile(templateFileName(t.name), serializeTemplate(t));
    if (where) this.#host.setNotice(`Saved ${where}`);
    return where;
  }
  /** Why a template cannot be recalled right now (hardware rules, editing lock), or null. */
  blocked(): string | null {
    return hardwareBlock(this.#host.source(), "blockTemplate") ?? (this.#host.editing() ? null : "Turn editing on (unlock) first.");
  }
  /**
   * Place a new block of the template's kind in the chain (an empty `slot`, or on `wire` with later blocks shifting) and
   * recall the template onto it. Two undo steps: the chain edit, then the settings.
   */
  async place(entry: TemplateEntry, slot: number, wire?: number): Promise<boolean> {
    const h = this.#host;
    const tree = h.tree();
    if (!tree || !h.requireEditing("add effects")) return false;
    const blocked = hardwareBlock(h.source(), "blockTemplate");
    if (blocked) { h.setNotice(blocked); return false; }
    const pe = PICKER.find((p) => p.desc === entry.template.kind);
    if (!pe) { h.setNotice(`This app cannot place a ${entry.template.label}.`); return false; }
    const had = new Set(parseChain(tree)?.slots ?? []);
    // The picker entry's own settings (mode, folder switches) are part of the template, so they are not applied twice.
    if (!(await h.addBlock(slot, { ...pe, sets: undefined, simOnly: false }, wire))) return false;
    const now = h.tree();
    const added = (now ? parseChain(now)?.slots ?? [] : []).find((p) => p && !had.has(p));
    if (!added) return false;
    return h.recall(entry, added);
  }
}
