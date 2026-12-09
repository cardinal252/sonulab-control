// State of the Models and IRs manager (a sheet over the app). Kept apart from the main store: it
// never touches the pedal. Phase 1 is the local library plus TONE3000; putting files on the
// pedal comes later (docs/tone3000.md).
import { librarySheet } from "./librarysheet.svelte";
import * as api from "./api";
import * as t3k from "./tone3000";
import { store } from "./store.svelte";
import { loadModelNotes, saveModelNotes, type ModelNote } from "./library";
import type { LibraryItem, ListTab, T3kModel, T3kPage, T3kSelection, T3kStatus, T3kTone } from "./tone3000";
import { t } from "./i18n.svelte";

export type ManagerTab = "tone3000" | "library" | "pedal";
export type PedalKind = "amp" | "drive" | "ir";
export const KIND_LIST: Record<PedalKind, string> = { amp: "root\\nam_amp", drive: "root\\nam_drive", ir: "root\\ir_list" };
const IR_LIST = "root\\ir_list", AMP_LIST = "root\\nam_amp", DRIVE_LIST = "root\\nam_drive";
/** The pedal list a library model goes in unless told otherwise: drives and pedals to the drive list, everything else to amps. */
const listFor = (i: LibraryItem) => (i.kind === "irs" ? IR_LIST : i.meta?.gear === "pedal" ? DRIVE_LIST : AMP_LIST);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

class ModelManager {
  /** The manager is the Models and IRs tab of the Library sheet: open means that tab is showing. */
  get open() { return librarySheet.open && (librarySheet.tab === "models" || librarySheet.tab === "tone3000"); }
  set open(v: boolean) { if (v) librarySheet.show("models"); else if (this.open) librarySheet.close(); }
  /** Which pedal list the Models and IRs tab shows beside the library: amp models, drive models or IRs. */
  kind = $state<PedalKind>("amp");
  setKind(k: PedalKind) { this.kind = k; this.send = null; this.bulk = null; }
  /** Library files ticked for a send (ids). While any is ticked, "send" means these; otherwise every file not yet on the pedal. */
  selected = $state<string[]>([]);
  isSelected(id: string) { return this.selected.includes(id); }
  toggleSelect(id: string) { this.selected = this.isSelected(id) ? this.selected.filter((x) => x !== id) : [...this.selected, id]; }
  /** Tick every file shown (or clear the ticks if they are all ticked already). */
  selectAll(files: LibraryItem[]) {
    const ids = files.map((f) => f.id);
    this.selected = ids.length && ids.every((id) => this.isSelected(id)) ? this.selected.filter((x) => !ids.includes(x)) : [...new Set([...this.selected, ...ids])];
  }
  /** Folders of the current kind, sorted. */
  foldersFor(kind: PedalKind): string[] {
    const k = kind === "ir" ? "irs" : "models";
    return [...new Set(this.items.filter((i) => i.kind === k && i.folder).map((i) => i.folder))].sort((a, b) => a.localeCompare(b));
  }
  /** Folders folded shut in the library list ("kind/folder"). */
  closed = $state<string[]>([]);
  toggleFolder(key: string) { this.closed = this.closed.includes(key) ? this.closed.filter((x) => x !== key) : [...this.closed, key]; }
  /** The move-to-folder form: which files, and the folder name typed (empty = no folder). */
  moveForm = $state<{ ids: string[]; folder: string; busy: boolean } | null>(null);
  startMove(ids: string[]) { this.moveForm = ids.length ? { ids, folder: "", busy: false } : null; }
  /** Move the files in the form into its folder. Notes, ticks and "sent as" names follow each file to its new id. */
  async moveNow() {
    const f = this.moveForm;
    if (!f || f.busy) return;
    f.busy = true;
    this.error = "";
    try {
      const notes = { ...this.notes };
      const picked = new Set(this.selected);
      for (const id of f.ids) {
        const moved = await t3k.moveLibraryItem(id, f.folder);
        if (moved.id === id) continue;
        if (notes[id]) { notes[moved.id] = notes[id]; delete notes[id]; }
        if (picked.delete(id)) picked.add(moved.id);
      }
      this.notes = notes;
      this.#saveNotes();
      this.selected = [...picked];
      this.moveForm = null;
    } catch (e) {
      this.error = msg(e);
      f.busy = false;
    }
    this.items = await t3k.library();
  }
  /** The library file being dragged towards a pedal slot. */
  dragId = $state<string | null>(null);
  /** Library files shown beside a pedal list that match the filter: IR files for IRs, every model file for amp and drive. */
  filesFor(kind: PedalKind): LibraryItem[] {
    return this.items
      .filter((i) => i.kind === (kind === "ir" ? "irs" : "models") && this.matches(i))
      .sort((a, b) => (a.folder ?? "").localeCompare(b.folder ?? "") || a.file.localeCompare(b.file, undefined, { sensitivity: "base" }));
  }
  tab = $state<ManagerTab>("tone3000");
  status = $state<T3kStatus | null>(null);
  error = $state("");
  /** Waiting for the browser sign-in to finish. */
  waiting = $state(false);

  list = $state<ListTab>("favorites");
  query = $state("");
  tones = $state<T3kTone[]>([]);
  page = $state(1);
  totalPages = $state(1);
  loading = $state(false);

  detail = $state<T3kSelection | null>(null);
  /** model id -> state of its download button. */
  dl = $state<Record<number, "busy" | "done">>({});

  items = $state<LibraryItem[]>([]);
  confirmDelete = $state<string | null>(null);

  /** The IR being sent to the pedal: which one, into which slot, under which name. `dup` is the name of a copy of this file already on the pedal (sent from here earlier); `force` is the user's go-ahead to send it again. */
  send = $state<{ id: string; list: string; slot: number; name: string; busy: boolean; dup: string | null; force: boolean; progress: number } | null>(null);

  /** What the last import did, for the line under the Library bar. */
  importNote = $state("");
  /** Files are being copied in (a big zip takes a while). */
  importing = $state(false);
  /** A bulk send of IRs: the plan (which file into which slot, under which name), then progress. */
  bulk = $state<{ kind: "irs" | "models"; plan: { id: string; list: string; slot: number; name: string }[]; busy: boolean; done: number; failed: string[] } | null>(null);

  /** Tags and notes the user keeps on library files, and where each was sent on the pedal. Remembered per pedal on this computer. */
  notes = $state<Record<string, ModelNote>>({});
  /** Filter for the library tab: matches names, tags and notes. */
  filter = $state("");
  #notesFor = "";
  #loadNotes() {
    const device = store.name;
    if (this.#notesFor !== device) { this.notes = loadModelNotes(device); this.#notesFor = device; }
  }
  #saveNotes() { if (!saveModelNotes(store.name, this.notes)) this.error = t("library.mm.tagsFull"); }
  /** Replace all the notes and keep them (a portable-backup restore). */
  restoreNotes(notes: Record<string, ModelNote>) {
    this.#notesFor = store.name;
    this.notes = notes;
    this.#saveNotes();
  }
  /** What a library file is called in the list: the user's own name, else the tone's title, else the file's name. */
  displayName(i: LibraryItem): string {
    const own = this.notes[i.id]?.title;
    if (own) return own;
    const m = i.meta;
    return m ? (m.model_name && m.model_name !== m.title ? `${m.title} – ${m.model_name}` : m.title) : i.file;
  }
  noteOf(id: string): ModelNote { return this.notes[id] ?? { tags: [], note: "" }; }
  setNote(id: string, note: string) {
    this.notes = { ...this.notes, [id]: { ...this.noteOf(id), note: note.slice(0, 300) } };
    this.#saveNotes();
  }
  /** The user's own name for a library file ("" puts the file's own name back). */
  setTitle(id: string, title: string) {
    this.notes = { ...this.notes, [id]: { ...this.noteOf(id), title: title.trim().slice(0, 80) || undefined } };
    this.#saveNotes();
  }
  /** The library file whose info panel is open. */
  infoId = $state<string | null>(null);
  /** The pedal entry being dragged to a new place (its list and slot). */
  pedalDrag = $state<{ list: string; slot: number } | null>(null);
  /** Dropped on slot `to` of `list`: move the dragged entry there when it came from the same list. */
  async dropPedal(list: string, to: number) {
    const d = this.pedalDrag;
    this.pedalDrag = null;
    if (!d || d.list !== list || d.slot === to) return;
    await this.moveOnPedal(list, d.slot, to);
  }
  /** Replace the tags from a comma-separated string: trimmed, lower-cased, unique, at most 12 of 24 characters. */
  setTags(id: string, text: string) {
    const tags = [...new Set(text.split(",").map((t) => t.trim().toLowerCase().slice(0, 24)).filter(Boolean))].slice(0, 12);
    this.notes = { ...this.notes, [id]: { ...this.noteOf(id), tags } };
    this.#saveNotes();
  }
  /** Whether a library file is already on the pedal, from an earlier send here: the name it went under if so. */
  onPedalAs(id: string): string | null {
    const as = this.notes[id]?.sentAs;
    const lists = id.startsWith("irs/") ? [IR_LIST] : [AMP_LIST, DRIVE_LIST];
    return as && lists.some((l) => { const v = store.tree?.get(l)?.value; return Array.isArray(v) && (v as unknown[]).some((n) => typeof n === "string" && n.toLowerCase() === as.toLowerCase()); }) ? as : null;
  }
  /** Library items matching the filter text (name, tags, note, file name). */
  matches(i: LibraryItem): boolean {
    const q = this.filter.trim().toLowerCase();
    if (!q) return true;
    const n = this.noteOf(i.id);
    const m = i.meta;
    return [i.file, n.title ?? "", m?.title ?? "", m?.model_name ?? "", m?.creator ?? "", n.note, ...n.tags].some((t) => t.toLowerCase().includes(q));
  }

  /** Search filters handed to TONE3000's own browser. The pedal's supported NAM architecture is not known yet, so the user chooses. */
  format = $state<"" | "nam" | "ir">("");
  architecture = $state<"1" | "2" | "custom">("1");

  #seq = 0;

  async show(tab: ManagerTab = "tone3000") {
    librarySheet.show(tab === "tone3000" ? "tone3000" : "models");
    this.tab = tab === "pedal" ? "library" : tab;
    this.error = "";
    this.#loadNotes();
    await this.refresh();
  }
  close() {
    if (this.waiting) void this.cancelSignIn();
    this.open = false;
    this.detail = null;
    this.confirmDelete = null;
  }

  /** Back to a fresh, closed manager (tests, and a clean slate after signing out). */
  reset() {
    this.#seq++;
    this.open = false;
    this.tab = "tone3000";
    this.status = null;
    this.error = "";
    this.waiting = false;
    this.list = "favorites";
    this.query = "";
    this.tones = [];
    this.page = 1;
    this.totalPages = 1;
    this.loading = false;
    this.detail = null;
    this.dl = {};
    this.items = [];
    this.confirmDelete = null;
    this.send = null;
    this.bulk = null;
    this.importNote = "";
    this.importing = false;
    this.selected = [];
    this.moveForm = null;
    this.notes = {};
    this.#notesFor = "";
    this.filter = "";
    this.format = "";
    this.architecture = "1";
  }

  async refresh() {
    try {
      this.status = await t3k.status();
      this.items = await t3k.library();
      if (this.status.signedIn && !this.tones.length && !this.detail) await this.load(true);
    } catch (e) {
      this.error = msg(e);
    }
  }

  setTab(t: ManagerTab) {
    this.tab = t;
    this.error = "";
    if (t === "library") void t3k.library().then((i) => (this.items = i)).catch((e) => (this.error = msg(e)));
  }

  /** Sign in (the splash's Continue). */
  async continueSignIn() {
    await this.#signIn({ select: false });
  }
  /** TONE3000's own browser: pick a tone there, land on its page here. */
  async browse() {
    await this.#signIn({ select: true, format: this.format, architecture: this.architecture });
  }
  async #signIn(opts: t3k.SignInOpts) {
    if (this.waiting) return;
    this.error = "";
    this.waiting = true;
    try {
      const sel = await t3k.signIn(opts);
      this.status = await t3k.status();
      if (sel) this.detail = sel;
      else if (this.status.signedIn) await this.load(true);
    } catch (e) {
      this.error = msg(e);
    } finally {
      this.waiting = false;
    }
  }
  async cancelSignIn() {
    await t3k.cancelSignIn().catch(() => {});
  }
  async signOut() {
    try {
      await t3k.signOut();
      const open = this.open, tab = this.tab, items = this.items, sheetTab = librarySheet.tab;
      this.reset();
      if (open) librarySheet.show(sheetTab);
      this.tab = tab;
      this.items = items;
      this.status = await t3k.status();
    } catch (e) {
      this.error = msg(e);
    }
  }

  async setList(l: ListTab) {
    this.list = l;
    this.detail = null;
    await this.load(true);
  }
  async search(q: string) {
    this.query = q;
    await this.load(true);
  }
  async load(reset: boolean) {
    const seq = ++this.#seq;
    const page = reset ? 1 : this.page + 1;
    this.loading = true;
    this.error = "";
    try {
      const r: T3kPage = await t3k.tones(this.list, this.query, page);
      if (seq !== this.#seq) return; // a newer request replaced this one
      this.tones = reset ? r.data : [...this.tones, ...r.data];
      this.page = r.page;
      this.totalPages = r.total_pages;
    } catch (e) {
      if (seq === this.#seq) this.error = msg(e);
    } finally {
      if (seq === this.#seq) this.loading = false;
    }
  }

  async openTone(id: number) {
    this.error = "";
    try {
      this.detail = await t3k.tone(id);
    } catch (e) {
      this.error = msg(e);
    }
  }
  back() {
    this.detail = null;
    this.error = "";
  }

  inLibrary(m: T3kModel) {
    return this.items.some((i) => i.meta?.model_id === m.id);
  }
  async download(m: T3kModel) {
    if (this.dl[m.id] === "busy") return;
    this.error = "";
    this.dl[m.id] = "busy";
    try {
      await t3k.download(m.tone_id, m.id);
      this.items = await t3k.library();
      this.dl[m.id] = "done";
    } catch (e) {
      delete this.dl[m.id];
      this.error = msg(e);
    }
  }

  /** Empty slots of a pedal list (0-based): the IR list unless another is given. */
  emptySlots(list = IR_LIST): number[] {
    const v = store.tree?.get(list)?.value;
    return Array.isArray(v) ? (v as unknown[]).flatMap((n, i) => (n ? [] : [i])) : [];
  }
  emptyIrSlots(): number[] { return this.emptySlots(IR_LIST); }
  /** The name an IR gets on the pedal: from its tone (or file name), plain ASCII, made unique among `taken` (lower-case names). */
  #irName(item: LibraryItem, taken: Set<string>): string {
    const m = item.meta;
    const base = this.notes[item.id]?.title || (m ? (m.model_name && m.model_name !== m.title ? `${m.title} ${m.model_name}` : m.title) : item.file.replace(/\.(wav|nam)$/i, ""));
    const fallback = item.kind === "irs" ? "IR" : "Model";
    let name = t3k.pedalName(base) || fallback;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${t3k.pedalName(base).slice(0, 29).trim()} ${k}`;
    return name;
  }
  #takenNames(list: string) {
    return new Set(((store.tree?.get(list)?.value as string[] | undefined) ?? []).map((n) => n.toLowerCase()));
  }

  /** Add several `.nam` and `.wav` files to the library at once; each goes where its extension says. */
  async importFiles() {
    if (this.importing) return;
    this.error = "";
    this.importNote = "";
    this.importing = true;
    try {
      const r = await t3k.importFiles();
      if (!r) return;
      this.items = await t3k.library();
      const count = (k: string) => r.added.filter((i) => i.kind === k).length;
      this.importNote = [
        t("library.mm.imported", { models: count("models"), irs: count("irs") }),
        ...(r.skipped.length ? [t("library.mm.importSkipped", { n: r.skipped.length, list: r.skipped.map((s) => `${s.file} (${s.reason})`).join("; ") })] : []),
      ].join(" ");
    } catch (e) {
      this.error = msg(e);
    } finally {
      this.importing = false;
    }
  }

  /** Library files of a kind (matching the filter) not yet on the pedal, that a bulk send would take. */
  bulkCandidates(kind: "irs" | "models" = "irs"): LibraryItem[] {
    const picked = this.items.filter((i) => i.kind === kind && this.isSelected(i.id));
    if (picked.length) return picked.filter((i) => !this.onPedalAs(i.id));
    return this.items.filter((i) => i.kind === kind && this.matches(i) && !this.onPedalAs(i.id));
  }
  /** Whether a send of `kind` would take the ticked files rather than every new one. */
  hasPicked(kind: "irs" | "models"): boolean { return this.items.some((i) => i.kind === kind && this.isSelected(i.id)); }
  /** Plan a bulk send: each candidate into the next empty slot of its list (IRs: the IR list; models: amp or drive by gear), under a unique name. Files beyond what a list has room for are left out. */
  startBulk(kind: "irs" | "models" = "irs", into?: string) {
    const free = new Map<string, number[]>();
    const taken = new Map<string, Set<string>>();
    const plan: { id: string; list: string; slot: number; name: string }[] = [];
    for (const item of this.bulkCandidates(kind)) {
      const list = into ?? listFor(item);
      if (!free.has(list)) { free.set(list, this.emptySlots(list)); taken.set(list, this.#takenNames(list)); }
      const slot = free.get(list)!.shift();
      if (slot === undefined) continue;
      const name = this.#irName(item, taken.get(list)!);
      taken.get(list)!.add(name.toLowerCase());
      plan.push({ id: item.id, list, slot, name });
    }
    this.bulk = { kind, plan, busy: false, done: 0, failed: [] };
    this.send = null;
    this.error = "";
  }
  /** How many candidates a bulk send of `kind` has no room for. */
  bulkLeftOut(kind: "irs" | "models"): number {
    return this.bulkCandidates(kind).length - (this.bulk?.plan.length ?? 0);
  }
  /** Send the planned files one after another. A file the pedal refuses (not 48 kHz mono, say) is reported and its slot goes to the next file of that list; three refusals in a row stop the run. */
  async sendBulk() {
    const b = this.bulk;
    if (!b || b.busy) return;
    b.busy = true;
    b.done = 0;
    b.failed = [];
    this.error = "";
    const slots = new Map<string, number[]>();
    for (const p of b.plan) slots.set(p.list, [...(slots.get(p.list) ?? []), p.slot]);
    const next = new Map<string, number>();
    let streak = 0;
    for (const p of b.plan) {
      const k = next.get(p.list) ?? 0;
      const slot = slots.get(p.list)![k];
      const err = p.list === IR_LIST ? await store.uploadIr(slot, p.name, p.id) : await store.uploadModel(p.list, slot, p.name, p.id);
      if (err) {
        b.failed.push(`${p.id.replace(/^(irs|models)\//, "")}: ${err}`);
        if (++streak >= 3) break;
        continue;
      }
      streak = 0;
      next.set(p.list, k + 1);
      b.done++;
      this.notes = { ...this.notes, [p.id]: { ...this.noteOf(p.id), sentAs: p.name } };
      this.#saveNotes();
    }
    b.busy = false;
    if (!b.failed.length) { this.bulk = null; this.selected = this.selected.filter((id) => !b.plan.some((p) => p.id === id)); }
    else this.error = t("library.mm.bulkFailed", { done: b.done, list: b.failed.join("; ") });
  }

  startSend(item: LibraryItem, into?: string) {
    const list = into ?? listFor(item);
    const name = this.#irName(item, this.#takenNames(list));
    this.send = { id: item.id, list, slot: this.emptySlots(list)[0] ?? -1, name, busy: false, dup: this.onPedalAs(item.id), force: false, progress: 0 };
    this.error = "";
  }
  /** A library file dropped on a slot of a pedal list: send it there at once, or open the form when it is already on the pedal. */
  dropOnSlot(list: string, slot: number) {
    const item = this.items.find((i) => i.id === this.dragId);
    this.dragId = null;
    if (!item) return;
    if ((item.kind === "irs") !== (list === KIND_LIST.ir)) { this.error = t("library.mm.dropWrongList"); return; }
    if (!this.emptySlots(list).includes(slot)) { this.error = t("library.mm.dropFull"); return; }
    this.startSend(item, list);
    this.send!.slot = slot;
    if (!this.send!.dup) void this.sendNow();
  }
  /** Choose the amp or the drive list for a model in the send form: its first empty slot, and a name unique there. */
  setSendList(list: string) {
    const d = this.send;
    const item = d && this.items.find((i) => i.id === d.id);
    if (!d || !item || item.kind !== "models") return;
    d.list = list;
    d.slot = this.emptySlots(list)[0] ?? -1;
    d.name = this.#irName(item, this.#takenNames(list));
  }
  async sendNow() {
    const d = this.send;
    if (!d || d.busy) return;
    if (d.dup && !d.force) { this.error = t("library.mm.alreadySent", { name: d.dup }); return; }
    d.busy = true;
    this.error = "";
    d.progress = 0;
    const progress = (done: number, total: number) => { d.progress = total ? done / total : 0; };
    const err = d.list === IR_LIST ? await store.uploadIr(d.slot, d.name, d.id, progress) : await store.uploadModel(d.list, d.slot, d.name, d.id, progress);
    if (err) {
      this.error = err;
      d.busy = false;
    } else {
      this.notes = { ...this.notes, [d.id]: { ...this.noteOf(d.id), sentAs: d.name } };
      this.#saveNotes();
      this.send = null;
    }
  }

  /** The pedal row being renamed (`list`, `slot`, the name typed so far). */
  rename = $state<{ list: string; slot: number; name: string; busy: boolean } | null>(null);
  /** The pedal row waiting for a delete to be confirmed, as `list:slot`. */
  confirmPedalDelete = $state<string | null>(null);
  /** A pedal edit or download is running (the buttons wait). */
  pedalBusy = $state(false);
  startRename(list: string, slot: number, name: string) { this.confirmPedalDelete = null; this.rename = { list, slot, name, busy: false }; }
  async #pedalOp(op: () => Promise<string | null>) {
    if (this.pedalBusy) return false;
    this.pedalBusy = true;
    this.error = "";
    try {
      const err = await op();
      if (err) this.error = err;
      return !err;
    } finally {
      this.pedalBusy = false;
    }
  }
  async renameNow() {
    const r = this.rename;
    if (!r) return;
    if (await this.#pedalOp(() => store.editModel(r.list, () => api.renameModel(r.list, r.slot, r.name.trim()), t("library.mm.renamedNotice", { name: r.name.trim() })))) this.rename = null;
  }
  async deleteOnPedal(list: string, slot: number) {
    this.confirmPedalDelete = null;
    await this.#pedalOp(() => store.editModel(list, () => api.deleteModel(list, slot), t("library.mm.deletedNotice")));
  }
  async moveOnPedal(list: string, from: number, to: number) {
    await this.#pedalOp(() => store.editModel(list, () => api.moveModel(list, from, to), t("library.mm.movedNotice")));
  }
  /** Copy a NAM model off the pedal into the library (folder "From pedal"), then show the library again. */
  async copyFromPedal(list: string, slot: number, name: string) {
    this.importNote = "";
    await this.#pedalOp(async () => {
      const r = await store.readModel(list, slot, name);
      if (r.error || !r.item) return r.error ?? t("library.mm.downloadNone");
      this.items = await t3k.library();
      this.importNote = t("library.mm.fromPedalDone", { name });
      return null;
    });
  }

  async remove(id: string) {
    this.confirmDelete = null;
    try {
      await t3k.deleteLibraryItem(id);
      this.selected = this.selected.filter((x) => x !== id);
      this.items = await t3k.library();
      for (const k of Object.keys(this.dl)) if (!this.#inLibraryId(Number(k))) delete this.dl[Number(k)];
    } catch (e) {
      this.error = msg(e);
    }
  }
  #inLibraryId(modelId: number) {
    return this.items.some((i) => i.meta?.model_id === modelId);
  }
}

export const models = new ModelManager();
