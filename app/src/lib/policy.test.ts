import { describe, expect, it } from "vitest";
import { hardwareBlock, hardwareWritable, TUNER_ON, TUNER_REF, HEADPHONES } from "./policy";

describe("hardware write policy (mirrors stomp_core::policy)", () => {
  it("the simulator may write anything", () => {
    expect(hardwareWritable("sim", "chain")).toBe(true);
    expect(hardwareWritable("sim", "value", "root\\sys\\key")).toBe(true);
  });
  it("USB and Bluetooth only get the verified writes", () => {
    for (const src of ["usb", "ble"]) {
      for (const p of ["root\\app\\gate\\on_off", "root\\app\\output\\vol", "root\\app\\output\\tempo_bpm", TUNER_ON, TUNER_REF, HEADPHONES])
        expect(hardwareWritable(src, "value", p), p).toBe(true);
      expect(hardwareWritable(src, "presetSelect")).toBe(true);
      expect(hardwareWritable(src, "chain")).toBe(true);
      expect(hardwareWritable(src, "presetSave")).toBe(true);
      expect(hardwareWritable(src, "presetMove")).toBe(true); // between stored presets, confirmed 2026-12-05
      expect(hardwareBlock(src, "action")).toMatch(/simulator only on this connection/);
      expect(hardwareWritable(src, "model")).toBe(true); // confirmed over USB 2026-12-09
      for (const l of ["root\\nam_amp", "root\\ir_list", "root\\nam_drive"]) expect(hardwareBlock(src, "modelEdit", l), l).toBeNull(); // rename, delete, reorder: confirmed over USB 2026-12-09 on all three lists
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
    expect(hardwareBlock("sim", "controllerAssign")).toBeNull();
    expect(hardwareBlock("sim", "firmwareUpdate")).toBeNull();
    for (const src of ["usb", "ble", "wifi"]) {
      expect(hardwareBlock(src, "knobAssign")).toContain("simulator only");
      expect(hardwareBlock(src, "controllerAssign")).toBeNull(); // confirmed over USB 2026-12-06 (a plain value write inside a controller stays blocked, below)
      expect(hardwareBlock(src, "presetStoreAt")).toBeNull(); // save as into a chosen empty slot, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetStore")).toBeNull(); // save as into the first empty slot, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetDelete")).toBeNull(); // delete, confirmed 2026-12-05
      expect(hardwareBlock(src, "presetNew")).toBeNull(); // a blank new preset, confirmed 2026-12-05
      expect(hardwareBlock(src, "midiSend")).toContain("simulator only");
      expect(hardwareBlock(src, "firmwareUpdate")).toContain("simulator only"); // our sender is untried on a pedal (the wire format was recorded from VoidX 2026-12-08)
      expect(hardwareBlock(src, "modelUpload")).toBeNull(); // `.nam` upload confirmed over USB 2026-12-09
      expect(hardwareBlock(src, "irUpload")).toBeNull(); // confirmed over USB 2026-12-06
      expect(hardwareBlock(src, "value", "root\\app\\output\\pst\\ctl1\\lnk1")).toContain("simulator only");
      for (const leaf of ["src", "opt1_address", "lnk2\\lnk", "lnk3\\max"]) expect(hardwareBlock(src, "value", `root\\app\\output\\pst\\ctl2\\${leaf}`), leaf).toContain("simulator only");
    }
    expect(hardwareBlock("usb", "value", "root\\app\\gate\\threshold")).toBeNull();
  });
});

describe("effect templates", () => {
  it("are simulator only on a pedal until tried there (their writes are ordinary values, but the recall as a whole is not confirmed)", () => {
    expect(hardwareBlock("sim", "blockTemplate")).toBeNull();
    for (const src of ["usb", "ble", "wifi"]) expect(hardwareBlock(src, "blockTemplate")).toContain("simulator only");
  });
});
