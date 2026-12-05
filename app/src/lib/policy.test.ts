import { describe, expect, it } from "vitest";
import { hardwareBlock, hardwareWritable, TUNER_ON, TUNER_REF } from "./policy";

describe("hardware write policy (mirrors stomp_core::policy)", () => {
  it("the simulator may write anything", () => {
    expect(hardwareWritable("sim", "chain")).toBe(true);
    expect(hardwareWritable("sim", "value", "root\\sys\\key")).toBe(true);
  });
  it("USB and Bluetooth only get the verified writes", () => {
    for (const src of ["usb", "ble"]) {
      for (const p of ["root\\app\\gate\\on_off", "root\\app\\output\\vol", "root\\app\\output\\tempo_bpm", TUNER_ON, TUNER_REF])
        expect(hardwareWritable(src, "value", p), p).toBe(true);
      expect(hardwareWritable(src, "presetSelect")).toBe(true);
      expect(hardwareWritable(src, "chain")).toBe(true);
      expect(hardwareWritable(src, "presetSave")).toBe(true);
      expect(hardwareWritable(src, "presetMove")).toBe(true); // between stored presets, confirmed 2026-12-05
      for (const k of ["model", "action"] as const)
        expect(hardwareBlock(src, k)).toMatch(/simulator only on this connection/);
      for (const p of ["root\\sys\\wifi\\ssid", "root\\sys\\wifi\\password", "ROOT\\SYS\\WIFI\\SSID"])
        expect(hardwareWritable(src, "value", p), p).toBe(true);
      for (const p of ["root\\app\\router", "root\\app\\preset", "root\\sys\\key", "root\\sys\\wifi\\state", "root\\sys\\wifi", "root\\settings\\misc\\x", "root\\settings\\tuner\\tuner\\lvl", "root\\presets"])
        expect(hardwareWritable(src, "value", p), p).toBe(false);
    }
  });
});

describe("knob assignment and preset store", () => {
  it("are simulator only, and controller links cannot be written as plain values on a pedal", () => {
    expect(hardwareBlock("sim", "knobAssign")).toBeNull();
    for (const src of ["usb", "ble", "wifi"]) {
      expect(hardwareBlock(src, "knobAssign")).toContain("simulator only");
      expect(hardwareBlock(src, "presetStoreAt")).toBeNull(); // save as into a chosen empty slot, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetStore")).toBeNull(); // save as into the first empty slot, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetDelete")).toBeNull(); // delete, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetNew")).toBeNull(); // a blank new preset, confirmed 2026-12-05
      expect(hardwareBlock(src, "midiSend")).toContain("simulator only");
      expect(hardwareBlock(src, "value", "root\\app\\output\\pst\\ctl1\\lnk1")).toContain("simulator only");
    }
    expect(hardwareBlock("usb", "value", "root\\app\\gate\\threshold")).toBeNull();
  });
});
