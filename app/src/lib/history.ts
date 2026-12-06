// Undo and redo for edits to the preset being worked on. Pure bookkeeping: the store records what changed
// and replays `before` / `after` through its normal checked writes, so undo is just another edit.
export interface Edit {
  /** Parameter edits (path, value before, value after). */
  values: { path: string; before: unknown; after: unknown }[];
  /** Short text for a tooltip, e.g. "Amp · Gain" or "Signal chain". */
  label: string;
}

/** Edits to one parameter closer together than this are one step (a slider drag, a run of knob turns). */
export const MERGE_MS = 1200;
export const MAX_STEPS = 200;

export class EditHistory {
  #done: Edit[] = [];
  #undone: Edit[] = [];
  /** Where the saved state is: `#done.length` at the last save/load, or -1 when it is no longer reachable. */
  #clean = 0;
  #lastAt = 0;

  get canUndo() { return this.#done.length > 0; }
  get canRedo() { return this.#undone.length > 0; }
  get undoLabel() { return this.#done[this.#done.length - 1]?.label ?? ""; }
  get redoLabel() { return this.#undone[this.#undone.length - 1]?.label ?? ""; }
  /** True when the current state is the one that was last saved or loaded. */
  get atClean() { return this.#clean === this.#done.length; }
  get size() { return this.#done.length; }

  /** Forget everything; the state now in front of us is the clean one (preset loaded, saved, connected). */
  reset() {
    this.#done = [];
    this.#undone = [];
    this.#clean = 0;
    this.#lastAt = 0;
  }

  /** The saved state is where we are now (after a save). The steps stay so they can still be undone. */
  markClean() { this.#clean = this.#done.length; }

  /** Something changed that cannot be undone here: the clean point is unreachable. */
  markUnrecorded() { this.#clean = -1; }

  /** Record one parameter change. A change to the same single parameter soon after the last one extends it. */
  record(path: string, before: unknown, after: unknown, label: string, now = Date.now()) {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    this.#undone = [];
    const top = this.#done[this.#done.length - 1];
    if (top && top.values.length === 1 && top.values[0].path === path && now - this.#lastAt <= MERGE_MS && this.#clean !== this.#done.length) {
      top.values[0].after = after;
      this.#lastAt = now;
      if (JSON.stringify(top.values[0].before) === JSON.stringify(after)) this.#done.pop(); // dragged back to where it started
      return;
    }
    this.#push({ values: [{ path, before, after }], label }, now);
  }

  /** Record several changes as one step (a chain edit, a snapshot applied). */
  recordMany(values: Edit["values"], label: string, now = Date.now()) {
    const real = values.filter((v) => JSON.stringify(v.before) !== JSON.stringify(v.after));
    if (!real.length) return;
    this.#undone = [];
    this.#push({ values: real, label }, now);
  }

  #push(e: Edit, now: number) {
    this.#done.push(e);
    this.#lastAt = now;
    if (this.#done.length > MAX_STEPS) {
      this.#done.shift();
      if (this.#clean > 0) this.#clean--; else if (this.#clean === 0) this.#clean = -1;
    }
  }

  /** The step to undo (it moves to the redo side). The caller writes each `before`. */
  undo(): Edit | null {
    const e = this.#done.pop();
    if (!e) return null;
    this.#undone.push(e);
    this.#lastAt = 0;
    return e;
  }

  redo(): Edit | null {
    const e = this.#undone.pop();
    if (!e) return null;
    this.#done.push(e);
    this.#lastAt = 0;
    return e;
  }
}
