// State of the Models and IRs manager (a sheet over the app). Kept apart from the main store: it
// never touches the pedal. Phase 1 is the local library plus TONE3000; putting files on the
// pedal comes later (docs/tone3000.md).
import * as t3k from "./tone3000";
import { store } from "./store.svelte";
import type { LibraryItem, ListTab, T3kModel, T3kPage, T3kSelection, T3kStatus, T3kTone } from "./tone3000";

export type ManagerTab = "tone3000" | "library" | "pedal";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

class ModelManager {
  open = $state(false);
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

  /** The IR being sent to the pedal: which one, into which slot, under which name. */
  send = $state<{ id: string; slot: number; name: string; busy: boolean } | null>(null);

  /** Search filters handed to TONE3000's own browser. The pedal's supported NAM architecture is not known yet, so the user chooses. */
  format = $state<"" | "nam" | "ir">("");
  architecture = $state<"1" | "2" | "custom">("1");

  #seq = 0;

  async show(tab: ManagerTab = "tone3000") {
    this.open = true;
    this.tab = tab;
    this.error = "";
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
      const open = this.open, tab = this.tab, items = this.items;
      this.reset();
      this.open = open;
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

  /** Empty slots of the pedal's IR list (0-based). */
  emptyIrSlots(): number[] {
    const v = store.tree?.get("root\\ir_list")?.value;
    return Array.isArray(v) ? (v as unknown[]).flatMap((n, i) => (n ? [] : [i])) : [];
  }
  startSend(item: LibraryItem) {
    const m = item.meta;
    const base = m ? (m.model_name && m.model_name !== m.title ? `${m.title} ${m.model_name}` : m.title) : item.file.replace(/\.wav$/i, "");
    const taken = new Set(((store.tree?.get("root\\ir_list")?.value as string[] | undefined) ?? []).map((n) => n.toLowerCase()));
    let name = t3k.pedalName(base) || "IR";
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${t3k.pedalName(base).slice(0, 29).trim()} ${k}`;
    this.send = { id: item.id, slot: this.emptyIrSlots()[0] ?? -1, name, busy: false };
    this.error = "";
  }
  async sendNow() {
    const d = this.send;
    if (!d || d.busy) return;
    d.busy = true;
    this.error = "";
    const err = await store.uploadIr(d.slot, d.name, d.id);
    if (err) {
      this.error = err;
      d.busy = false;
    } else this.send = null;
  }

  async remove(id: string) {
    this.confirmDelete = null;
    try {
      await t3k.deleteLibraryItem(id);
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
