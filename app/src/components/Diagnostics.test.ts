import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";

const calls: [string, unknown][] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown) => {
    calls.push([cmd, args]);
    if (cmd === "diagnostics_report") return "REPORT TEXT";
    if (cmd === "save_export") return "/tmp/stompstation-diagnostics.txt";
    return undefined;
  }),
}));

import Diagnostics from "./Diagnostics.svelte";

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.unstubAllGlobals();
});

describe("Diagnostics", () => {
  it("is off by default, switches on, remembers it, and copies and saves the log", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(Diagnostics);
    expect(screen.queryByTestId("diag-copy")).toBeNull();
    await fireEvent.click(screen.getByTestId("diag-switch"));
    await waitFor(() => expect(screen.getByTestId("diag-copy")).toBeTruthy());
    expect(calls).toContainEqual(["diagnostics_set", { on: true }]);
    expect(localStorage.getItem("stomp.diagnostics")).toBe("on");

    await fireEvent.click(screen.getByTestId("diag-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("REPORT TEXT"));

    await fireEvent.click(screen.getByTestId("diag-save"));
    await waitFor(() => expect(screen.getByTestId("diag-note").textContent).toContain("stompstation-diagnostics.txt"));
    expect(calls).toContainEqual(["save_export", { fileName: "stompstation-diagnostics.txt", contents: "REPORT TEXT" }]);

    await fireEvent.click(screen.getByTestId("diag-clear"));
    await waitFor(() => expect(calls.some((c) => c[0] === "diagnostics_clear")).toBe(true));
    await fireEvent.click(screen.getByTestId("diag-switch"));
    await waitFor(() => expect(localStorage.getItem("stomp.diagnostics")).toBe("off"));
  });

  it("is not shown in the browser build", () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    render(Diagnostics);
    expect(screen.queryByTestId("diagnostics")).toBeNull();
  });
});
