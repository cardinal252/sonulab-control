import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";

let inTauri = () => false;
const saveTextFile = vi.fn(async (_n: string, _t: string) => "report.txt");
const unitReportData = vi.fn();
vi.mock("./lib/api", async (orig) => ({ ...(await orig<typeof import("./lib/api")>()), inTauri: () => inTauri(), saveTextFile: (n: string, t: string) => saveTextFile(n, t), unitReportData: (...a: unknown[]) => unitReportData(...a) }));

import UnitReport from "./components/UnitReport.svelte";
import { store } from "./lib/store.svelte";
import { Tree } from "./lib/model";

beforeEach(() => {
  inTauri = () => false;
  saveTextFile.mockImplementation(async () => "report.txt");
  saveTextFile.mockClear();
  unitReportData.mockReset();
  store.tree = new Tree([
    { path: "root\\sys\\_name", meta: { value: "StompStation CORE" } },
    { path: "root\\sys\\_ver", meta: { value: "1.1.2" } },
    { path: "root\\sys\\key", meta: { value: "SECRET-LICENCE" } },
  ]);
});

describe("unit report card", () => {
  it("saves a report without the private values", async () => {
    render(UnitReport);
    await fireEvent.input(screen.getByTestId("unit-report-note"), { target: { value: "bought 2026" } });
    await fireEvent.click(screen.getByTestId("unit-report-save"));
    await vi.waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    const [name, text] = saveTextFile.mock.calls[0];
    expect(name).toBe("stompstation-core-1.1.2-report.txt");
    expect(text).toContain("StompStation CORE");
    expect(text).toContain("bought 2026");
    expect(text).not.toContain("SECRET-LICENCE");
    expect((await screen.findByTestId("unit-report-status")).textContent).toContain("report.txt");
  });

  it("copies the report to the clipboard and says so", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(UnitReport);
    await fireEvent.click(screen.getByTestId("unit-report-copy"));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).not.toContain("SECRET-LICENCE");
    expect((await screen.findByTestId("unit-report-status")).textContent).not.toBe("");
  });

  it("shows the reason when copying or saving fails, and nothing when the save is cancelled", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("no clipboard"); } }, configurable: true });
    render(UnitReport);
    await fireEvent.click(screen.getByTestId("unit-report-copy"));
    expect((await screen.findByTestId("unit-report-status")).textContent).toContain("no clipboard");
    saveTextFile.mockImplementation(async () => { throw new Error("disk full"); });
    await fireEvent.click(screen.getByTestId("unit-report-save"));
    await vi.waitFor(() => expect(screen.getByTestId("unit-report-status").textContent).toContain("disk full"));
    saveTextFile.mockImplementation(async () => null as unknown as string);
    await fireEvent.click(screen.getByTestId("unit-report-save"));
    await vi.waitFor(() => expect(screen.queryByTestId("unit-report-status")).toBeNull());
  });

  it("uses the app version in the desktop app and the buttons are off with no unit", async () => {
    inTauri = () => true;
    vi.doMock("@tauri-apps/api/app", () => ({ getVersion: async () => "9.9.9" }));
    render(UnitReport);
    await fireEvent.click(screen.getByTestId("unit-report-save"));
    await vi.waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    expect(saveTextFile.mock.calls[0][1]).toMatch(/9\.9\.9|unknown/);
    store.tree = null;
    await vi.waitFor(() => expect((screen.getByTestId("unit-report-save") as HTMLButtonElement).disabled).toBe(true));
  });
});

describe("unit report card on the start screen", () => {
  it("reads the unit over the chosen link and reports what went wrong without a session", async () => {
    unitReportData.mockResolvedValueOnce({
      source: "usb", name: "StompStation Original", version: "0.9", skipped: ["root\\odd\\line"], problems: ["reading the settings failed: timed out"],
      nodes: [{ path: "root\\sys\\key", meta: { value: "" } }],
    });
    store.tree = null;
    render(UnitReport, { offline: true, sources: ["usb", "wifi", "sim"], address: "192.168.1.20:5555" });
    expect(screen.getByTestId("unit-report-via").querySelectorAll("option").length).toBe(2);
    await fireEvent.click(screen.getByTestId("unit-report-save"));
    await vi.waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    expect(unitReportData).toHaveBeenCalledWith("usb", undefined);
    const [name, text] = saveTextFile.mock.calls[0];
    expect(name).toBe("stompstation-original-0.9-report.txt");
    expect(text).toContain("unit name: StompStation Original");
    expect(text).toContain("reading the settings failed: timed out");
    expect(text).toContain("root\\odd\\line");
  });
});
