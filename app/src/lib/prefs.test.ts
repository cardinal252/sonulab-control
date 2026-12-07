import { afterEach, describe, expect, it, vi } from "vitest";
import * as p from "./prefs";

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("preferences", () => {
  it("round-trips each preference and falls back to defaults", () => {
    expect([p.loadControlStyle(), p.loadTunerStyle(), p.loadTheme(), p.loadAccent(), p.loadDevMode(), p.loadSidebar("d")]).toEqual(["dials", "needle", "dark", p.DEFAULT_ACCENT, false, true]);
    p.saveControlStyle("sliders"); p.saveTunerStyle("strobe"); p.saveTheme("light"); p.saveAccent("#30D158"); p.saveDevMode(true); p.saveSidebar("d", false);
    expect([p.loadControlStyle(), p.loadTunerStyle(), p.loadTheme(), p.loadAccent(), p.loadDevMode(), p.loadSidebar("d")]).toEqual(["sliders", "strobe", "light", "#30D158", true, false]);
    p.saveSidebar("d", true); p.saveDevMode(false); p.saveTheme("bogus" as any);
    expect([p.loadSidebar("d"), p.loadDevMode(), p.loadTheme()]).toEqual([true, false, "dark"]);
  });

  it("survives blocked storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(p.loadTheme()).toBe("dark");
    expect(() => p.saveTheme("light")).not.toThrow();
  });

  it("checks accents for legibility", () => {
    expect(p.contrastWithWhite("nonsense")).toBe(0);
    expect(p.contrastWithWhite("#000000")).toBeGreaterThan(20);
    expect(p.legibleAccent("zzz")).toBe(p.DEFAULT_ACCENT);
    expect(p.legibleAccent("#FFFF00")).not.toBe("#FFFF00"); // darkened until legible
    expect(p.contrastWithWhite(p.legibleAccent("#FFFF00"))).toBeGreaterThanOrEqual(3);
    expect(p.legibleAccent("#102030")).toBe("#102030");
    expect(p.legibleAccent("#FFFFFF")).toMatch(/^#[0-9A-F]{6}$/); // white darkens to a passing grey
    expect(p.checkedAccent("#ff9f0a")).toBe("#FF9F0A"); // a swatch, case-insensitively
    expect(p.checkedAccent("#FFFF00")).not.toBe("#FFFF00");
  });

  it("applies theme and accent to the page", () => {
    p.applyAppearance("light", "#123456");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--color-accent")).toBe("#123456");
  });

  it("keeps only well-formed bridge rules and ignores a bad stored value", () => {
    localStorage.clear();
    expect(p.loadBridge()).toEqual({ off: [], rules: [] });
    localStorage.setItem("stomp.bridge", JSON.stringify({ off: 7, rules: "nope" }));
    expect(p.loadBridge()).toEqual({ off: [], rules: [] }); // wrong types fall back
    const good = { channel: null, cc: 1, target: "root\\app\\x", min: 0, max: 100 };
    localStorage.setItem("stomp.bridge", JSON.stringify({ off: ["IAC", 5], rules: [good, { cc: 1.5, target: "a", min: 0, max: 1 }, { cc: 2, target: 5, min: 0, max: 1 }, { cc: 3, target: "a", min: "x", max: 1 }, null] }));
    expect(p.loadBridge()).toEqual({ off: ["IAC"], rules: [good] }); // an old saved port is ignored: every port is listened on
    localStorage.setItem("stomp.bridge", "{not json");
    expect(p.loadBridge()).toEqual({ off: [], rules: [] });
    p.saveBridge({ off: ["P"], rules: [good] });
    expect(p.loadBridge().off).toEqual(["P"]);
    localStorage.clear();
  });
});
