// The demo pedal's MIDI test and controller assignment, checked on what actually changes (browser demo only).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../../public/tree.json";
import * as api from "./api";

const CTL = "root\\settings\\misc\\ctl3";
const GATE = "root\\app\\gate\\threshold";

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await api.connect("sim");
});
afterEach(async () => { await api.disconnect(); vi.unstubAllGlobals(); });

describe("demo MIDI", () => {
  it("a CC mapped through an assigned controller moves the target in proportion", async () => {
    await api.assignController(CTL, { slot: 1, cc: 60, target: GATE, min: 0, max: 100 });
    const hi = await api.sendMidi("cc", 1, 60, 127);
    expect(hi.note).toMatch(/^set root\\app\\gate\\threshold to /);
    expect(hi.changes).toHaveLength(1);
    const lo = await api.sendMidi("cc", 1, 60, 0);
    expect(Number(lo.changes[0].value)).toBeLessThan(Number(hi.changes[0].value));
    expect((await api.sendMidi("cc", 1, 61, 0)).note).toBe("ignored: no control is mapped to CC 61");
  });
  it("a controller link to an on/off switch turns it on above half range and off below", async () => {
    const sw = "root\\app\\gate\\on_off";
    await api.assignController(CTL, { slot: 1, cc: 62, target: sw, min: 0, max: 100 });
    expect((await api.sendMidi("cc", 1, 62, 127)).changes[0].value).toBe("ON");
    expect((await api.sendMidi("cc", 1, 62, 0)).changes[0].value).toBe("OFF");
  });
  it("a built-in CC switches a block, and CC 21 and 22 step the presets round", async () => {
    expect((await api.sendMidi("cc", 1, 9, 127)).note).toBeTruthy();
    const up = await api.sendMidi("cc", 1, 21);
    expect(up.note).toMatch(/^switched to preset /);
    const down = await api.sendMidi("cc", 1, 22);
    expect(down.note).toMatch(/^switched to preset /);
    expect(down.note).not.toBe(up.note);
  });
  it("a program change on a mapped number switches to that preset", async () => {
    const r = await api.sendMidi("pc", 1, 3);
    expect(r.note).toMatch(/^switched to preset /);
    expect(r.changes.length).toBeGreaterThan(0);
  });
  it("another channel is ignored with the channel the pedal listens on", async () => {
    expect((await api.sendMidi("cc", 2, 10)).note).toBe("ignored: the pedal listens on channel 1");
  });
  it("a program change with no preset on that number is ignored", async () => {
    expect((await api.sendMidi("pc", 1, 127)).note).toBe("ignored: no preset answers to PC 127");
  });
});

describe("demo preset slots and controllers", () => {
  it("refuses a controller whose source is not set up, and one that already answers to another CC", async () => {
    await expect(api.assignController("root\\settings\\misc\\ctl4", { slot: 1, cc: 40, target: "", min: 0, max: 100 })).rejects.toThrow(/has not been set up/);
    await api.assignController(CTL, { slot: 1, cc: 60, target: GATE, min: 0, max: 100 });
    await expect(api.assignController(CTL, { slot: 2, cc: 70, target: "root\\app\\gate\\on_off", min: 0, max: 100 })).rejects.toThrow(/already answers to another CC/);
    await expect(api.assignController(CTL, { slot: 2, cc: 60, target: "root\\app\\gate\\on_off", min: 0, max: 100 })).resolves.toBeTruthy();
  });
  it("a new preset has nowhere to go when every slot is in use", async () => {
    let made = 0;
    for (;;) {
      try { await api.storePreset(`Fill ${made}`); made++; } catch (e) { expect((e as Error).message).toBe("every preset slot is in use"); break; }
      if (made > 200) throw new Error("slots never ran out");
    }
    expect(made).toBeGreaterThan(0);
  });
});
