import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";

const calls: string[] = [];
let downloadError: string | null = null;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "update_download" && downloadError) throw downloadError;
    return undefined;
  }),
}));

import ConnectScreen from "./components/ConnectScreen.svelte";
import { updates } from "./lib/updates.svelte";

beforeEach(() => {
  calls.length = 0;
  downloadError = null;
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  updates.available = { version: "9.9.9", current: "0.9.1", notes: null };
  updates.ready = false;
  updates.dismissed = false;
  updates.downloading = false;
  updates.installing = false;
  updates.status = "";
});
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("Connection screen update prompt", () => {
  it("offers the download, then Install and relaunch or Later; nothing installs by itself", async () => {
    render(ConnectScreen);
    expect(screen.getByTestId("update-banner-text").textContent).toMatch(/9\.9\.9/);
    await fireEvent.click(screen.getByTestId("banner-download"));
    await waitFor(() => expect(screen.getByTestId("banner-install")).toBeTruthy());
    expect(screen.getByTestId("update-banner-text").textContent).toMatch(/ready to install/);
    expect(calls).toContain("update_download");
    expect(calls).not.toContain("update_install");
    await fireEvent.click(screen.getByTestId("banner-later"));
    expect(screen.queryByTestId("update-banner")).toBeNull();
    expect(calls).not.toContain("update_install");
  });

  it("shows a failed download and keeps the prompt", async () => {
    downloadError = "Download failed: offline";
    render(ConnectScreen);
    await fireEvent.click(screen.getByTestId("banner-download"));
    await waitFor(() => expect(screen.getByTestId("update-banner-error").textContent).toMatch(/offline/));
    expect(screen.getByTestId("banner-download")).toBeTruthy();
  });

  it("shows nothing when there is no update", () => {
    updates.available = null;
    render(ConnectScreen);
    expect(screen.queryByTestId("update-banner")).toBeNull();
  });
});
