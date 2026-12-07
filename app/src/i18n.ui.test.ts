import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/svelte";
import { i18n, t, tn, fmtNumber } from "./lib/i18n.svelte";
import ConnectScreen from "./components/ConnectScreen.svelte";

beforeEach(() => { cleanup(); localStorage.clear(); i18n.set("en"); });

describe("language", () => {
  it("t() follows the chosen language and sets <html lang>", () => {
    expect(t("header.save")).toBe("Save");
    i18n.set("de");
    expect(t("header.save")).toBe("Speichern");
    expect(document.documentElement.lang).toBe("de");
    i18n.set("it");
    expect(t("header.undoTip", { label: "Volume" })).toBe("Annulla: Volume");
  });
  it("the choice is remembered, and auto follows the browser", () => {
    i18n.set("nl");
    expect(localStorage.getItem("stomp.locale")).toBe("nl");
    i18n.init();
    expect(i18n.locale).toBe("nl");
    i18n.set("auto");
    expect(i18n.locale).toBe("en"); // jsdom reports en-US
  });
  it("numbers use the language's separators", () => {
    expect(fmtNumber(1234.5)).toBe("1,234.5");
    i18n.set("de");
    expect(fmtNumber(1234.5)).toBe("1.234,5");
  });
  it("pseudo-locale marks every converted string and keeps parameters", () => {
    i18n.set("pseudo");
    expect(t("header.undoTip", { label: "X" })).toMatch(/^\[.*X.*\]$/);
    expect(tn("missing.key", 2)).toMatch(/^\[.*\]$/);
  });
  it("the start screen re-renders in the new language", async () => {
    render(ConnectScreen);
    expect(screen.getByText("Try the demo")).toBeTruthy();
    i18n.set("de");
    expect(await screen.findByText("Demo ausprobieren")).toBeTruthy();
  });
});
