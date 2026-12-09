import { describe, it, expect } from "vitest";
import { Tree, type RawNode } from "./model";
import { buildUnitReport, reportFileName, safeValue, REDACTED } from "./unitReport";

const SECRETS = ["AAAA-BBBB-LICENCE-KEY-1234", "hunter2-pedal-pw", "MyHomeNetwork", "wifi-pass-9", "ABCDEF0123456789ABCDEF012345", "My Secret Alias", "Song For Anna"];

function tree(name = "StompStation CORE"): Tree {
  const n = (path: string, meta: Record<string, unknown>): RawNode => ({ path, meta });
  return new Tree([
    n("root\\sys\\_name", { desc: "Name", value: name, type: "item", def: "VoidX Device" }),
    n("root\\sys\\_ver", { desc: "Version", value: "1.1.2", type: "item" }),
    n("root\\sys\\_arch", { desc: "Arch", value: "CM4", type: "item" }),
    n("root\\sys\\_id", { desc: "Id", value: SECRETS[4], type: "item", def: SECRETS[4] }),
    n("root\\sys\\_license", { desc: "License", value: "sscore", type: "item" }),
    n("root\\sys\\key", { desc: "Key", value: SECRETS[0], type: "item" }),
    n("root\\sys\\pwd", { desc: "Password", value: SECRETS[1], type: "item" }),
    n("root\\sys\\alias", { desc: "Alias", value: SECRETS[5], type: "item" }),
    n("root\\sys\\wifi", { desc: "WiFi", value: "", type: "item" }),
    n("root\\sys\\wifi\\ssid", { desc: "SSID", value: SECRETS[2], type: "item" }),
    n("root\\sys\\wifi\\password", { desc: "Password", value: SECRETS[3], type: "item" }),
    n("root\\sys\\wifi\\state", { desc: "State", value: "DISCONNECTED", type: "item" }),
    n("root\\presets", { desc: "Presets", value: [SECRETS[6], "Another"] }),
    n("root\\app\\preset", { desc: "Preset", value: SECRETS[6], type: "plist", ref: "root\\presets" }),
    n("root\\app\\router", { desc: "Router", value: [["a", "s", "b"]], type: "router" }),
    n("root\\settings\\misc\\fsw_mode", { desc: "Footswitch mode", value: "A-B-C", type: "enum", options: ["A-B-C", "Step"] }),
  ]);
}

describe("unit report", () => {
  it("never contains a private value", () => {
    const text = buildUnitReport({ tree: tree(), source: "usb", appVersion: "0.9.6", note: "hello" });
    for (const s of SECRETS) expect(text).not.toContain(s);
  });

  it("keeps what is needed to support the unit", () => {
    const text = buildUnitReport({ tree: tree(), source: "usb", appVersion: "0.9.6", note: "no sound on out 2" });
    expect(text).toContain("unit name: StompStation CORE");
    expect(text).toContain("firmware: 1.1.2");
    expect(text).toContain("licence code: sscore");
    expect(text).toContain("1 footswitch\n");
    expect(text).toContain("no sound on out 2");
    expect(text).toContain('root\\settings\\misc\\fsw_mode:{"desc":"Footswitch mode","value":"A-B-C"');
    expect(text).toContain("DISCONNECTED");
    expect(text).toContain("settings\\misc\\out_mode"); // listed as missing from this fake unit
  });

  it("keeps 'nothing set' visible and treats an odd licence value as a key", () => {
    expect(safeValue({ path: "root\\sys\\pwd", value: "" })).toBe("");
    expect(safeValue({ path: "root\\sys\\pwd", value: "x" })).toBe(REDACTED);
    expect(safeValue({ path: "root\\sys\\_license", value: "sspro" })).toBe("sspro");
    expect(safeValue({ path: "root\\sys\\_license", value: "XXXX-YYYY-ZZZZ-1234" })).toBe(REDACTED);
    expect(safeValue({ path: "root\\app\\reverb\\mix", value: 0.5 })).toBe(0.5);
  });

  it("names the file after the unit and firmware, with no id", () => {
    expect(reportFileName(tree())).toBe("stompstation-core-1.1.2-report.txt");
    expect(reportFileName(tree("StompStation PRO"))).toBe("stompstation-pro-1.1.2-report.txt");
  });
});
