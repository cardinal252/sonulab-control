// Smoothing for the tuner display. The note and cents are worked out in the Rust core
// (`stomp_core::tuner`); this only makes the readout calm: it eases the needle between
// samples, holds the last note when the signal drops, and ignores noise and one-off octave errors.
import { t } from "./i18n.svelte";

export interface TunerSample {
  freq: number;
  level: number;
  on: boolean;
  note: string | null;
  midi: number | null;
  octave: number | null;
  cents: number | null;
}

/** Below this input level (dB) a reading is noise and is ignored. */
export const NOISE_FLOOR_DB = -50;
/** How long the last note stays up after the signal drops. */
export const HOLD_MS = 300;
/** Needle easing time constant. */
export const TAU_MS = 100;

export interface Display {
  /** A note is being shown (live or held). */
  active: boolean;
  note: string | null;
  octave: number | null;
  /** Eased offset in cents (-50..50). */
  cents: number;
  freq: number;
  level: number;
}

export class TunerSmoother {
  #midi: number | null = null;
  #note: string | null = null;
  #octave: number | null = null;
  #target = 0;
  #eased = 0;
  #freq = 0;
  #level = -60;
  #lastValid = -Infinity;
  #pendingMidi: number | null = null;
  #lastFrame: number | null = null;

  reset() {
    this.#midi = null; this.#note = null; this.#octave = null;
    this.#target = 0; this.#eased = 0; this.#freq = 0; this.#level = -60;
    this.#lastValid = -Infinity; this.#pendingMidi = null; this.#lastFrame = null;
  }

  push(s: TunerSample, now: number) {
    this.#level = s.level;
    if (!s.on || s.midi == null || s.cents == null || s.note == null || !(s.freq > 0) || s.level < NOISE_FLOOR_DB) return;
    if (this.#midi !== null && s.midi !== this.#midi) {
      // A jump of exactly one or more octaves in one sample is almost always a detector slip:
      // wait for a second matching sample before believing it.
      const octaveJump = (s.midi - this.#midi) % 12 === 0;
      if (octaveJump && this.#pendingMidi !== s.midi) { this.#pendingMidi = s.midi; return; }
      this.#eased = s.cents; // a genuinely new note: don't sweep the needle across
    }
    this.#pendingMidi = null;
    this.#midi = s.midi; this.#note = s.note; this.#octave = s.octave;
    this.#target = Math.max(-50, Math.min(50, s.cents));
    this.#freq = s.freq;
    this.#lastValid = now;
  }

  /** Advance the easing to `now` (ms) and return what to draw. */
  frame(now: number): Display {
    const dt = this.#lastFrame === null ? 0 : Math.min(100, Math.max(0, now - this.#lastFrame));
    this.#lastFrame = now;
    const active = now - this.#lastValid <= HOLD_MS && this.#midi !== null;
    const target = active ? this.#target : 0;
    this.#eased += (target - this.#eased) * (1 - Math.exp(-dt / TAU_MS));
    if (!active && this.#midi !== null && now - this.#lastValid > HOLD_MS) { this.#midi = null; this.#pendingMidi = null; }
    return { active, note: active ? this.#note : null, octave: active ? this.#octave : null, cents: this.#eased, freq: active ? this.#freq : 0, level: this.#level };
  }
}

export type TuneState = "in" | "close" | "off";
export const tuneState = (cents: number): TuneState => (Math.abs(cents) <= 5 ? "in" : Math.abs(cents) <= 15 ? "close" : "off");

export const centsText = (c: number) => {
  const r = Math.round(c);
  const value = `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}`;
  return t(Math.abs(r) <= 5 ? "chrome.tuner.centsIn" : r < 0 ? "chrome.tuner.centsFlat" : "chrome.tuner.centsSharp", { value });
};
