import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";

let reply: unknown = null;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "update_check") { if (reply instanceof Error) throw reply; return reply; }
    return undefined;
  }),
}));

import SettingsView from "./components/SettingsView.svelte";
import { store } from "./lib/store.svelte";
import { updates } from "./lib/updates.svelte";

beforeEach(async () => {
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  updates.available = null;
  updates.status = "";
  updates.installing = false;
});
afterEach(async () => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  await store.disconnect();
  vi.unstubAllGlobals();
});

const openAbout = async () => {
  render(SettingsView);
  await fireEvent.click(await screen.findByRole("button", { name: /About/ }));
};

describe("Settings > About > Updates", () => {
  it("checks, says it is up to date, and remembers the start-up switch", async () => {
    reply = null;
    await openAbout();
    await fireEvent.click(await screen.findByTestId("update-check"));
    await waitFor(() => expect(screen.getByTestId("update-status").textContent).toMatch(/latest version/));
    await fireEvent.click(screen.getByTestId("update-auto"));
    expect(updates.auto).toBe(false);
  });
  it("offers a newer version with its notes, and installs it", async () => {
    reply = { version: "9.9.9", current: "0.7.5", notes: "What changed" };
    await openAbout();
    await fireEvent.click(await screen.findByTestId("update-check"));
    await waitFor(() => expect(screen.getByTestId("update-status").textContent).toMatch(/9\.9\.9/));
    expect(screen.getByTestId("update-notes").textContent).toBe("What changed");
    await fireEvent.click(screen.getByTestId("update-install"));
    await waitFor(() => expect((screen.getByTestId("update-install") as HTMLButtonElement).disabled).toBe(true));
  });
  it("shows an error from the check", async () => {
    reply = new Error("offline");
    await openAbout();
    await fireEvent.click(await screen.findByTestId("update-check"));
    await waitFor(() => expect(screen.getByTestId("update-status").textContent).toMatch(/offline/));
  });
});
