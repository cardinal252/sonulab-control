// Level meters: bar lengths, zones, peak hold and polling rate.
import { describe, expect, it } from "vitest";
import { HOLD_MS, MeterState, barLength, intervalFor, zone } from "./meters.svelte";

describe("level meters", () => {
  it("maps dB to a bar length over -60..0", () => {
    expect(barLength(-110)).toBe(0);
    expect(barLength(-60)).toBe(0);
    expect(barLength(-30)).toBeCloseTo(0.5);
    expect(barLength(0)).toBe(1);
    expect(barLength(6)).toBe(1);
    expect(barLength(null)).toBe(0);
  });
  it("is green, then amber above -18 dB, then red above -6 dB", () => {
    expect([-40, -18, -17.9, -6, -5.9, 0].map(zone)).toEqual(["ok", "ok", "hot", "hot", "clip", "clip"]);
    expect(zone(null)).toBe("ok");
  });
  it("holds a peak for a while, lets it fall after, and forgets a channel that goes quiet", () => {
    const m = new MeterState();
    m.ingest({ inputs: [-10, null], outputs: [-20, -20] }, 0);
    expect(m.peaks.inputs).toEqual([-10, null]);
    m.ingest({ inputs: [-30, null], outputs: [-20, -20] }, 500);
    expect(m.levels.inputs[0]).toBe(-30);
    expect(m.peaks.inputs[0]).toBe(-10); // held
    m.ingest({ inputs: [-30, null], outputs: [-20, -20] }, HOLD_MS + 1);
    expect(m.peaks.inputs[0]).toBe(-30); // fell back
    m.ingest({ inputs: [-5, null], outputs: [-20, -20] }, HOLD_MS + 2);
    expect(m.peaks.inputs[0]).toBe(-5); // a louder one takes over at once
    m.stop();
    expect(m.levels.inputs).toEqual([null, null]);
  });
  it("reads more gently over the air than over a cable", () => {
    expect(intervalFor("usb")).toBeLessThan(intervalFor("ble"));
    expect(intervalFor("wifi")).toBe(intervalFor("ble"));
  });
});
