import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";

const calls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => { calls.push(cmd); return undefined; }),
}));

import UpdateBanner from "./components/UpdateBanner.svelte";
import { updates } from "./lib/updates.svelte";

beforeEach(() => {
  calls.length = 0;
  updates.available = { version: "9.9.9", current: "0.9.3", notes: null };
  updates.ready = false;
  updates.dismissed = false;
  updates.downloading = false;
  updates.installing = false;
  updates.status = "";
});
afterEach(cleanup);

describe("Update banner while a pedal is connected", () => {
  it("offers download, then install; Later hides it", async () => {
    render(UpdateBanner);
    await fireEvent.click(screen.getByTestId("main-banner-download"));
    await waitFor(() => expect(screen.getByTestId("main-banner-install")).toBeTruthy());
    expect(calls).toContain("update_download");
    expect(calls).not.toContain("update_install");
    await fireEvent.click(screen.getByTestId("main-banner-later"));
    expect(screen.queryByTestId("update-banner-main")).toBeNull();
  });
  it("shows nothing when no update is available", () => {
    updates.available = null;
    render(UpdateBanner);
    expect(screen.queryByTestId("update-banner-main")).toBeNull();
  });
});
