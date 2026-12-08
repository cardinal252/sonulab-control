// Input and output level meters: a slow read of the pedal's peak levels while the window is visible and
// nothing else is using the link, with a short peak hold so a brief clip stays visible. Read-only.
import { readMeters, type Meters } from "./api";
import { store } from "./store.svelte";

export const FLOOR_DB = -60;
/** How long a peak marker stays before it falls back (ms). */
export const HOLD_MS = 2000;
/** dB to a 0..1 bar length over FLOOR_DB..0. */
export const barLength = (db: number | null): number => (db === null || !Number.isFinite(db) ? 0 : Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB)));
/** Green below -18 dB, amber to -6, red above (about to clip). */
export const zone = (db: number | null): "ok" | "hot" | "clip" => (db !== null && db > -6 ? "clip" : db !== null && db > -18 ? "hot" : "ok");

/** How often to read, by connection: faster over a cable, gentler over the air. */
export const intervalFor = (source: string): number => (source === "usb" || source === "sim" ? 150 : 400);

export class MeterState {
  levels = $state<Meters>({ inputs: [null, null], outputs: [null, null] });
  peaks = $state<Meters>({ inputs: [null, null], outputs: [null, null] });
  #held: Record<string, { db: number; at: number }> = {};
  #timer: ReturnType<typeof setInterval> | undefined;
  #busy = false;

  /** Fold one reading in: levels as read, peaks held for HOLD_MS. */
  ingest(m: Meters, now: number) {
    const hold = (kind: "inputs" | "outputs") => m[kind].map((db, i) => {
      const key = `${kind}${i}`;
      if (db === null) { delete this.#held[key]; return null; }
      const h = this.#held[key];
      if (!h || db >= h.db || now - h.at > HOLD_MS) this.#held[key] = { db, at: now };
      return this.#held[key].db;
    });
    this.levels = { inputs: [...m.inputs], outputs: [...m.outputs] };
    this.peaks = { inputs: hold("inputs"), outputs: hold("outputs") };
  }

  async tick(now = Date.now()) {
    if (this.#busy || store.status !== "connected" || store.busy || store.view === "tuner") return;
    if (typeof document !== "undefined" && document.hidden) return;
    this.#busy = true;
    try { const m = await readMeters(now); store.applyPolled(m.changes ?? [], now); this.ingest(m, now); } catch { /* a failed read is the connection's problem, not the meters' */ } finally { this.#busy = false; }
  }

  start() {
    this.stop();
    void this.tick();
    this.#timer = setInterval(() => void this.tick(), intervalFor(store.source ?? ""));
  }
  stop() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    this.#held = {};
    this.levels = { inputs: [null, null], outputs: [null, null] };
    this.peaks = { inputs: [null, null], outputs: [null, null] };
  }
}
export const meters = new MeterState();
