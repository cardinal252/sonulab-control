// The portable backup: one file with the editor-side setup (and, if asked, every pedal preset), and a restore that shows
// what it would do before it does it. The work is in bundle.ts; this holds the dialog state and talks to the store.
// Reading the pedal for the presets is read-only (the same as Settings > Device > Backup); a restore never writes to it.
import * as api from "./api";
import { store } from "./store.svelte";
import { models } from "./models.svelte";
import { loadModelNotes } from "./library";
import { BUNDLE_MAX_BYTES, bundleFileName, parseBundle, restoreBundle, serializeBundle, type ParsedBundle, type RestoreState, type SectionId } from "./bundle";

const ALL: SectionId[] = ["presets", "library", "setlists", "bridge", "modelNotes", "templates"];

class Portable {
  /** Also read every preset from the pedal into the file (slow: it selects each preset in turn). */
  withPresets = $state(false);
  busy = $state(false);
  error = $state("");
  /** The file waiting in the preview, and its name. */
  bundle = $state<ParsedBundle | null>(null);
  fileName = $state("");
  chosen = $state<SectionId[]>([...ALL]);

  /** What this editor holds now: the preview and the restore both start from it. */
  state(): RestoreState {
    return { tree: store.tree, library: store.library, setlists: store.setlists.lists, bridgeRules: store.bridgeRules, modelNotes: loadModelNotes(store.name), templates: store.templates };
  }
  /** The restore worked out for the chosen sections; nothing is stored. */
  readonly result = $derived(this.bundle ? restoreBundle(this.bundle, this.state(), new Set(this.chosen)) : null);

  async export(): Promise<string | null> {
    if (this.busy) return null;
    this.busy = true;
    this.error = "";
    try {
      let presets = null;
      if (this.withPresets) {
        const b = await store.backupAll();
        if (!b) return null; // cancelled or failed: the reason is already shown
        presets = b.presets;
      }
      const { pdfs, left } = await store.collectSetlistPdfs(store.setlists.lists);
      const text = serializeBundle({
        device: store.name, firmware: store.version, presets, library: store.library, setlists: store.setlists.lists, pdfs,
        bridgeRules: store.bridgeRules, modelNotes: loadModelNotes(store.name), templates: store.templates,
      });
      if (text.length > BUNDLE_MAX_BYTES) throw new Error("This setup is too large for one file. Leave the pedal presets out, or export them on their own.");
      const where = await api.saveTextFile(bundleFileName(), text);
      if (where) store.notice = `Saved your setup: ${where}` + (left ? ` (${left} PDF${left === 1 ? " was" : "s were"} left out: missing or too large for one file)` : "");
      return where;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      return null;
    } finally { this.busy = false; }
  }

  /** Read a file and open the preview. Nothing is stored yet. */
  async load(file: { name: string; size: number; text: () => Promise<string> }) {
    this.error = "";
    try {
      if (file.size > BUNDLE_MAX_BYTES) throw new Error("That file is too large to be a setup file."); // the catch below adds the file name
      this.bundle = parseBundle(await file.text());
      this.fileName = file.name;
      this.chosen = ALL.filter((id) => this.bundle!.manifest.sections.some((s) => s.id === id && s.included) || (id === "presets" && this.bundle!.presets.length > 0));
    } catch (e) {
      this.bundle = null;
      this.error = `${file.name}: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  toggle(id: SectionId) { this.chosen = this.chosen.includes(id) ? this.chosen.filter((x) => x !== id) : [...this.chosen, id]; }
  close() { this.bundle = null; this.fileName = ""; }

  /** Store what the preview shows. Additive: nothing already here is replaced, and the pedal is not written to. */
  restore(): boolean {
    const r = this.result;
    if (!r || !this.bundle) return false;
    const done: string[] = [];
    const add = (id: SectionId) => r.report.find((x) => x.id === id)?.add ?? 0;
    if (add("presets") + add("library")) {
      if (!store.replaceLibrary(r.state.library)) { this.error = store.libraryError || "The browser could not store the library (storage is full)."; return false; }
      done.push(`${add("presets") + add("library")} snapshot${add("presets") + add("library") === 1 ? "" : "s"}`);
    }
    if (add("setlists")) { store.restoreSetlists(r.state.setlists, r.pdfs); done.push(`${add("setlists")} setlist${add("setlists") === 1 ? "" : "s"}`); }
    if (add("bridge")) { void store.setBridgeRules(r.state.bridgeRules); done.push(`${add("bridge")} MIDI rule${add("bridge") === 1 ? "" : "s"}`); }
    if (add("modelNotes")) { models.restoreNotes(r.state.modelNotes); done.push(`${add("modelNotes")} model note${add("modelNotes") === 1 ? "" : "s"}`); }
    if (add("templates")) { store.replaceTemplates(r.state.templates); done.push(`${add("templates")} template${add("templates") === 1 ? "" : "s"}`); }
    store.notice = done.length ? `Restored ${done.join(", ")}. Nothing was written to the pedal.` : "Nothing new to restore: it is all here already.";
    this.close();
    return true;
  }
}
export const portable = new Portable();
