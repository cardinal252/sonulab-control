import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";

let chosen: { name: string; size: number } | null = { name: "s_pro_2_5_3.upd", size: 5_981_560 };
let installError: Error | null = null;
const calls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "firmware_choose_file") return chosen;
    if (cmd === "firmware_install" && installError) throw installError;
    return undefined;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

import SettingsView from "./components/SettingsView.svelte";
import { store } from "./lib/store.svelte";
import { firmware } from "./lib/firmware.svelte";

beforeEach(async () => {
  localStorage.clear();
  calls.length = 0;
  installError = null;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim"); // before the desktop-shell marker, so the demo tree loads from fetch
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  store.setDevMode(true);
  firmware.file = null;
  firmware.installNote = "";
  firmware.installed = false;
});
afterEach(async () => {
  cleanup();
  store.setDevMode(false);
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  await store.disconnect();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const openAbout = async () => {
  render(SettingsView);
  await fireEvent.click(await screen.findByRole("button", { name: /About/ }));
};
const inUpdateMode = async () => {
  await waitFor(() => expect(store.tree).toBeTruthy());
  const get = store.tree!.get.bind(store.tree!);
  vi.spyOn(store.tree!, "get").mockImplementation((p: string) =>
    p === "root\\sys\\_upd" ? ({ value: "" } as never) : p === "root\\sys\\_ver" ? ({ value: "Update Mode" } as never) : get(p));
};

describe("Settings > About > Pedal firmware install", () => {
  it("chooses a file and says the pedal is not in update mode", async () => {
    await openAbout();
    expect(screen.getByTestId("fw-install-hint")).toBeTruthy();
    await fireEvent.click(screen.getByTestId("fw-choose"));
    await waitFor(() => expect(screen.getByTestId("fw-file").textContent).toMatch(/s_pro_2_5_3\.upd/));
    expect((screen.getByTestId("fw-install") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("fw-blocked")).toBeTruthy();
  });

  it("confirms, installs and says it is done; cancel backs out", async () => {
    await inUpdateMode();
    await openAbout();
    await fireEvent.click(screen.getByTestId("fw-choose"));
    await waitFor(() => expect((screen.getByTestId("fw-install") as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(screen.getByTestId("fw-install"));
    await fireEvent.click(screen.getByTestId("fw-confirm-cancel"));
    expect(screen.queryByTestId("fw-confirm")).toBeNull();
    await fireEvent.click(screen.getByTestId("fw-install"));
    await fireEvent.click(screen.getByTestId("fw-confirm-go"));
    await waitFor(() => expect(screen.getByTestId("fw-note")).toBeTruthy());
    expect(calls).toContain("firmware_install");
    expect(firmware.installed).toBe(true);
  });

  it("shows the backend's error", async () => {
    await inUpdateMode();
    installError = new Error("pedal stopped answering");
    await openAbout();
    await fireEvent.click(screen.getByTestId("fw-choose"));
    await waitFor(() => expect((screen.getByTestId("fw-install") as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(screen.getByTestId("fw-install"));
    await fireEvent.click(screen.getByTestId("fw-confirm-go"));
    await waitFor(() => expect(screen.getByTestId("fw-note").textContent).toMatch(/stopped answering/));
  });

  it("opens the vendor page and clears the chosen file", async () => {
    await firmware.openPage(true);
    expect(calls).toContain("firmware_open_page");
    firmware.file = { name: "x.upd", size: 1 };
    await firmware.clearFile();
    expect(firmware.file).toBeNull();
    expect(calls).toContain("firmware_clear");
  });
});
