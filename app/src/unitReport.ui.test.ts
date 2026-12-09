import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/svelte";

const saveTextFile = vi.fn(async (_n: string, _t: string) => "report.txt");
vi.mock("./lib/api", async (orig) => ({ ...(await orig<typeof import("./lib/api")>()), inTauri: () => false, saveTextFile: (n: string, t: string) => saveTextFile(n, t) }));

import UnitReport from "./components/UnitReport.svelte";
import { store } from "./lib/store.svelte";
import { Tree } from "./lib/model";

beforeEach(() => {
  saveTextFile.mockClear();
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
});
