// The tuner and Live mode (the performance screen), split out of the main store. Both are views the store switches to,
// and both poll the pedal themselves while open.
import * as api from "./api";
import { TunerSmoother, type TunerSample } from "./tuner";
import type { Tree } from "./model";
import { loadTunerStyle, saveTunerStyle, type TunerStyle } from "./prefs";
import { liveParamPaths } from "./live";

/** Live mode re-reads its four dials this often (~5 Hz). */
export const LIVE_POLL_MS = 200;
export const TUNER_ON = "root\\settings\\tuner\\on_off";

export type View = "main" | "settings" | "tuner" | "live";

/** What the tuner and Live mode need from the store. */
export interface TunerLiveHost {
  view(): View;
  setView(v: View): void;
  connected(): boolean;
  tree(): Tree | null;
  editing(): boolean;
  setEditing(on: boolean): void;
  /** A preset switch or chain write is in flight. */
  writing(): boolean;
  /** The one-at-a-time lock shared with the main poll, so two reads never overlap. */
  tryLock(): boolean;
  unlock(): void;
  applyChanges(changes: { path: string; value: unknown }[]): void;
  setNotice(text: string): void;
  setValue(path: string, value: unknown): void;
}

export class TunerLive {
  tunerStyle = $state<TunerStyle>(loadTunerStyle());
  /** Smooths the tuner readout; the view draws from it every animation frame. */
  readonly tuner = new TunerSmoother();
  #stopTuner: (() => void) | undefined;
  /** Counts tuner opens so a slow start that was superseded cleans up after itself. */
  #tunerOpen = 0;
  /** The tuner is reachable from Live mode too; closing it returns there. */
  #tunerFrom: "main" | "live" = "main";
  /** The padlock as the user had it when Live mode was entered (restored on leaving). */
  #editingBeforeLive = false;
  #liveTimer: ReturnType<typeof setInterval> | undefined;
  #host: TunerLiveHost;
  constructor(host: TunerLiveHost) { this.#host = host; }

  /** Opens with the tuner off, like the original app; its power button is explicit. */
  openTuner() {
    this.#tunerFrom = this.#host.view() === "live" ? "live" : "main";
    this.#host.setView("tuner");
    this.tuner.reset();
    const open = ++this.#tunerOpen;
    this.stopTunerPoll(); // never leave an earlier subscription running
    void api.startTuner((s) => this.tunerSample(s), (m) => { this.#host.setNotice(`Tuner stopped: ${m}`); }).then((stop) => {
      // Stale when the tuner was closed, or closed and reopened, while this was starting.
      if (this.#host.view() === "tuner" && this.#tunerOpen === open) this.#stopTuner = stop;
      else stop();
    }, (e) => { if (this.#tunerOpen === open) this.#host.setNotice(`Tuner stopped: ${e instanceof Error ? e.message : e}`); });
  }
  /** Feed one reading (from the Rust poll; tests call it directly). */
  tunerSample(s: TunerSample, now = performance.now()) {
    this.tuner.push(s, now);
  }
  stopTunerPoll() {
    this.#stopTuner?.();
    this.#stopTuner = undefined;
  }
  setTunerStyle(v: TunerStyle) { this.tunerStyle = v; saveTunerStyle(v); }
  /** Closing writes OFF if the tuner is on, so the pedal is never left in tuner mode. */
  closeTuner() {
    this.stopTunerPoll();
    this.#host.setView(this.#tunerFrom);
    this.#tunerFrom = "main";
    if (this.#host.tree()?.get(TUNER_ON)?.value === "ON") this.#host.setValue(TUNER_ON, "OFF");
  }

  /** Live mode: performance screen. Editing is locked while it is open and restored on leaving. */
  enterLive() {
    if (this.#host.view() === "live" || !this.#host.connected()) return;
    this.#editingBeforeLive = this.#host.editing();
    this.#host.setEditing(false);
    this.#host.setView("live");
    this.#startLive();
  }
  exitLive() {
    if (this.#host.view() !== "live") return;
    this.stopLive();
    this.#host.setView("main");
    this.#host.setEditing(this.#editingBeforeLive);
  }
  /** While Live is open: re-read just the four knob parameters ~5 times a second so the dials follow the pedal's knobs. */
  #startLive() {
    this.stopLive();
    const tick = async () => {
      const tree = this.#host.tree();
      if (!tree || this.#host.view() !== "live" || this.#host.writing() || !this.#host.tryLock()) return;
      try {
        const changes = await api.refreshPaths(liveParamPaths(tree));
        if (this.#host.tree() === tree && this.#host.view() === "live") this.#host.applyChanges(changes);
      } catch { /* a missed tick is fine; the main poll reports a dead link */ } finally { this.#host.unlock(); }
    };
    this.#liveTimer = setInterval(() => void tick(), LIVE_POLL_MS);
  }
  stopLive() {
    if (this.#liveTimer) clearInterval(this.#liveTimer);
    this.#liveTimer = undefined;
  }
}
