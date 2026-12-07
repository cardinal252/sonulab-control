// The Library of snapshots, preset files and whole-pedal backups, split out of the main store.
import * as api from "./api";
import { currentPreset, presetList as presetListOf } from "./model";
import { captureSnapshot, serializeSnapshot, snapshotFileName, type Snapshot } from "./snapshot";
import { MAX_ENTRIES, addToLibrary, parseImport, loadLibrary, saveLibrary, serializeBackup, type Backup, type LibraryEntry } from "./library";
import type { Tree } from "./model";

/** What the library needs from the store. */
export interface LibraryHost {
  tree(): Tree | null;
  /** Firmware version and device name of the connection. */
  version(): string;
  deviceName(): string;
  setNotice(text: string): void;
  setWriteError(text: string): void;
  dirty(): boolean;
  /** The preset was reloaded from the pedal: edits are gone and the history starts again. */
  markClean(): void;
  currentSnapshot(name?: string): Snapshot | null;
  selectPreset(name: string): Promise<void>;
  importAsNew(snap: Snapshot): Promise<boolean>;
  /** Run one preset operation at a time; false when the pedal was busy. */
  exclusive(fn: () => Promise<void>): Promise<boolean>;
  applyChanges(changes: { path: string; value: unknown }[]): void;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class SnapshotLibrary {
  entries = $state<LibraryEntry[]>(loadLibrary());
  error = $state("");
  readonly limit = MAX_ENTRIES;
  /** Progress of a whole-pedal backup while one runs. */
  backup = $state<{ done: number; total: number; name: string } | null>(null);
  #cancelBackup = false;
  #host: LibraryHost;
  constructor(host: LibraryHost) { this.#host = host; }

  #persist(): boolean {
    const ok = saveLibrary(this.entries);
    this.error = ok ? "" : "The browser could not store the library (storage is full). Export snapshots to files and delete some.";
    return ok;
  }
  /** Keep the sound on the pedal now (edits included) in the library. */
  saveCurrent(name?: string): LibraryEntry | null {
    const snap = this.#host.currentSnapshot(name);
    return snap ? this.add([snap])[0] ?? null : null;
  }
  /** Add snapshots (from a file or a backup) to the library; returns the entries added. A full library stops with a message. */
  add(snaps: Snapshot[]): LibraryEntry[] {
    const added: LibraryEntry[] = [];
    let items = this.entries;
    this.error = "";
    try {
      for (const s of snaps) { const r = addToLibrary(items, s); items = r.items; added.push(r.entry); }
    } catch (e) {
      this.error = msg(e);
    }
    const full = this.error;
    if (added.length) {
      const prev = this.entries;
      this.entries = items;
      if (!this.#persist()) { this.entries = prev; return []; }
    }
    this.error = full; // a full library is reported even when some snapshots were added
    return added;
  }
  /** Replace the whole list and keep it (a portable-backup restore); false, with the old list back, when storage refused. */
  replaceEntries(items: LibraryEntry[]): boolean {
    const prev = this.entries;
    this.entries = items;
    if (this.#persist()) return true;
    this.entries = prev;
    return false;
  }
  remove(id: string) {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.#persist();
  }
  setNote(id: string, note: string) {
    this.entries = this.entries.map((e) => (e.id === id ? { ...e, note: note.slice(0, 500) } : e));
    this.#persist();
  }

  /** Write a snapshot to a file the user chooses (the system Save dialog); resolves to where it went, or null if they cancelled. */
  async exportSnapshot(snap: Snapshot): Promise<string | null> {
    const where = await api.saveTextFile(snapshotFileName(snap.name), serializeSnapshot(snap));
    if (where) this.#host.setNotice(`Saved ${where}`);
    return where;
  }

  /**
   * Export the preset called `name` as a file. A preset that is not the active one is loaded first (asking about unsaved
   * edits), because the pedal only gives up a preset's sound when it is selected. The sound exported is what is on the pedal
   * now, unsaved edits included.
   */
  async exportPreset(name: string): Promise<string | null> {
    const tree = this.#host.tree();
    if (!tree) return null;
    if (currentPreset(tree) !== name) {
      await this.#host.selectPreset(name);
      const t = this.#host.tree();
      if (!t || currentPreset(t) !== name) return null;
    }
    const snap = this.#host.currentSnapshot(name);
    return snap ? this.exportSnapshot(snap).catch((e) => { this.#host.setWriteError(msg(e)); return null; }) : null;
  }

  /**
   * Import preset files. One preset file becomes a new preset in the first empty slot (refused on a real pedal until it has
   * been tried there); a backup file, or several files, go to the Library as snapshots to pick from. Resolves to a message
   * when something was wrong with a file, else null.
   */
  async importPresetFiles(files: { name: string; text: () => Promise<string> }[]): Promise<string | null> {
    const snaps = [];
    for (const f of files) {
      try { snaps.push(...parseImport(await f.text())); } catch (e) { return `${f.name}: ${e instanceof Error ? e.message : e}`; }
    }
    if (!snaps.length) return null;
    if (snaps.length === 1 && files.length === 1) { await this.#host.importAsNew(snaps[0]); return null; }
    const added = this.add(snaps);
    this.#host.setNotice(`Added ${added.length} of ${snaps.length} presets to the Library. Apply one there to use it.`);
    return this.error || null;
  }

  cancelBackup() { this.#cancelBackup = true; }

  /**
   * Read every stored preset into one backup file by selecting each in turn (read only: nothing is written but the
   * preset selection), then go back to the preset that was active. Needs no unsaved edits.
   */
  async backupAll(only?: string[]): Promise<Backup | null> {
    const tree = this.#host.tree();
    if (!tree || this.backup) return null;
    if (this.#host.dirty()) { this.#host.setNotice("Save or discard your edits before backing up."); return null; }
    const listed = presetListOf(tree);
    const picked = only ? listed.filter((p) => only.includes(p.name)) : listed;
    const names = picked.map((p) => p.name);
    const slots = only ? picked.map((p) => p.index) : undefined;
    const original = currentPreset(tree);
    const out: Snapshot[] = [];
    this.#cancelBackup = false;
    let failed = "";
    const ran = await this.#host.exclusive(async () => {
      try {
        for (const [i, name] of names.entries()) {
          if (this.#cancelBackup) break;
          this.backup = { done: i, total: names.length, name };
          if (currentPreset(tree) !== name) this.#host.applyChanges(await api.selectPreset(name));
          out.push(captureSnapshot(tree, { name, firmware: this.#host.version() }));
        }
      } catch (e) {
        failed = msg(e);
      } finally {
        try { if (currentPreset(tree) !== original) this.#host.applyChanges(await api.selectPreset(original)); } catch (e) { failed ||= `could not return to “${original}”: ${e instanceof Error ? e.message : e}`; }
        this.#host.markClean();
        this.backup = null;
      }
    });
    if (!ran) { this.#host.setNotice("The pedal is busy; try again in a moment."); return null; }
    if (failed) { this.#host.setWriteError(`Backup stopped: ${failed}`); return null; }
    if (this.#cancelBackup) { this.#host.setNotice("Backup cancelled."); return null; }
    return { format: "stompstation-backup", version: 1, created: new Date().toISOString(), device: this.#host.deviceName(), firmware: this.#host.version(), presets: out, ...(slots ? { slots } : {}) };
  }
  /** Export just these presets (by name) as one file, in slot order, with their slot numbers. Read only, like a backup. */
  async exportPresets(names: string[]): Promise<string | null> {
    const b = await this.backupAll(names);
    if (!b) return null;
    const where = await api.saveTextFile(`StompStation ${b.presets.length} presets ${b.created.slice(0, 10)}.stompbackup.json`, serializeBackup(b));
    if (where) this.#host.setNotice(`Exported ${b.presets.length} presets: ${where}`);
    return where;
  }
  async exportBackup(): Promise<string | null> {
    const b = await this.backupAll();
    if (!b) return null;
    const stamp = b.created.slice(0, 10);
    const where = await api.saveTextFile(`StompStation backup ${stamp}.stompbackup.json`, serializeBackup(b));
    if (where) this.#host.setNotice(`Backed up ${b.presets.length} presets: ${where}`);
    return where;
  }
}
