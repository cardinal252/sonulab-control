import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";

let failing = "";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === failing) throw new Error("boom");
    if (cmd === "diagnostics_report") return "R";
    if (cmd === "save_export") return null;
    return undefined;
  }),
}));

import Diagnostics from "./Diagnostics.svelte";
import { availableSources, clearDiagnostics, diagnosticsReport, setDiagnostics } from "../lib/api";

const tauri = (on: boolean) => {
  const w = window as unknown as Record<string, unknown>;
  if (on) w.__TAURI_INTERNALS__ = {}; else delete w.__TAURI_INTERNALS__;
};
beforeEach(() => { failing = ""; localStorage.clear(); tauri(true); });
afterEach(() => { cleanup(); tauri(false); vi.unstubAllGlobals(); });

describe("Diagnostics failures", () => {
  it("reports a failed switch, a failed copy and a failed or cancelled save", async () => {
    render(Diagnostics);
    failing = "diagnostics_set";
    await fireEvent.click(screen.getByTestId("diag-switch"));
    await waitFor(() => expect(screen.getByTestId("diag-note").textContent).toMatch(/Could not change diagnostics: boom/));
    failing = "";
    await fireEvent.click(screen.getByTestId("diag-switch"));
    await waitFor(() => expect(screen.getByTestId("diag-copy")).toBeTruthy());
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("no"); } } });
    await fireEvent.click(screen.getByTestId("diag-copy"));
    await waitFor(() => expect(screen.getByTestId("diag-note").textContent).toMatch(/Could not copy/));
    await fireEvent.click(screen.getByTestId("diag-save"));
    await waitFor(() => expect(screen.queryByTestId("diag-note")).toBeNull());
    failing = "save_export";
    await fireEvent.click(screen.getByTestId("diag-save"));
    await waitFor(() => expect(screen.getByTestId("diag-note").textContent).toMatch(/Could not save: boom/));
    failing = "diagnostics_report";
    await fireEvent.click(screen.getByTestId("diag-save"));
    await waitFor(() => expect(screen.getByTestId("diag-note").textContent).toMatch(/Could not save/));
  });
});

describe("diagnostics api in the browser build", () => {
  it("does nothing and offers every connection type", async () => {
    tauri(false);
    await setDiagnostics(true);
    await clearDiagnostics();
    expect(await diagnosticsReport()).toBe("");
    expect(await availableSources()).toEqual(["usb", "ble", "wifi", "sim"]);
  });
  it("asks the desktop shell, and falls back to everything when it cannot answer", async () => {
    failing = "";
    expect(await availableSources()).toEqual(["usb", "ble", "wifi", "sim"]);
    failing = "available_sources";
    expect(await availableSources()).toEqual(["usb", "ble", "wifi", "sim"]);
  });
});
