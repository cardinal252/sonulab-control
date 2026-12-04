import { describe, expect, it } from "vitest";
import { HOLD_MS, TunerSmoother, centsText, tuneState, type TunerSample } from "./tuner";

const s = (o: Partial<TunerSample> = {}): TunerSample => ({ freq: 82.4, level: -20, on: true, note: "E", midi: 40, octave: 2, cents: -4, ...o });

describe("tuner smoothing", () => {
  it("eases the needle toward the target (about 100 ms time constant) instead of jumping", () => {
    const t = new TunerSmoother();
    t.push(s({ cents: 0 }), 0); t.frame(0);
    t.push(s({ cents: 20 }), 10);
    expect(t.frame(10).cents).toBeLessThan(3);
    const at100 = t.frame(110).cents; // one time constant later: ~63% of the way
    expect(at100).toBeGreaterThan(10); expect(at100).toBeLessThan(15);
    for (let ms = 120; ms < 600; ms += 16) t.push(s({ cents: 20 }), ms), t.frame(ms);
    expect(t.frame(616).cents).toBeGreaterThan(19.5);
  });
  it("holds the last note for ~300 ms after the signal drops, then lets go", () => {
    const t = new TunerSmoother();
    t.push(s(), 0);
    t.push(s({ freq: 0, level: -60, note: null, midi: null, octave: null, cents: null }), 50);
    expect(t.frame(100)).toMatchObject({ active: true, note: "E", octave: 2 });
    expect(t.frame(HOLD_MS - 1).active).toBe(true);
    expect(t.frame(HOLD_MS + 20)).toMatchObject({ active: false, note: null });
  });
  it("ignores readings below the noise floor", () => {
    const t = new TunerSmoother();
    t.push(s({ level: -70 }), 0);
    expect(t.frame(10).active).toBe(false);
    t.push(s({ level: -49 }), 20);
    expect(t.frame(30).active).toBe(true);
  });
  it("needs two samples to accept an octave jump, but a new note is taken at once", () => {
    const t = new TunerSmoother();
    t.push(s(), 0);
    t.push(s({ midi: 52, octave: 3, note: "E", freq: 164.8 }), 30); // single-sample octave slip
    expect(t.frame(40).octave).toBe(2);
    t.push(s(), 60);
    expect(t.frame(70).octave).toBe(2); // the slip never became pending-confirmed
    t.push(s({ midi: 52, octave: 3, note: "E" }), 90);
    t.push(s({ midi: 52, octave: 3, note: "E" }), 120);
    expect(t.frame(130).octave).toBe(3);
    t.push(s({ midi: 45, octave: 2, note: "A", cents: 3 }), 150);
    expect(t.frame(160)).toMatchObject({ note: "A", octave: 2 });
  });
  it("shows nothing while the tuner is off", () => {
    const t = new TunerSmoother();
    t.push(s({ on: false }), 0);
    expect(t.frame(1).active).toBe(false);
  });
  it("state colours and text", () => {
    expect([0, 5, -6, 15, 16].map(tuneState)).toEqual(["in", "in", "close", "close", "off"]);
    expect(centsText(-4.2)).toBe("−4 cents • in tune");
    expect(centsText(12)).toBe("+12 cents • sharp");
    expect(centsText(-12)).toBe("−12 cents • flat");
  });
});
