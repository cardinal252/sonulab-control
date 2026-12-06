import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { store } from "../lib/store.svelte";
import BottomBar from "./BottomBar.svelte";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("BottomBar connection icon", () => {
  for (const src of ["usb", "ble", "wifi", "sim"]) {
    it(`draws an icon for ${src}`, () => {
      vi.spyOn(store, "source", "get").mockReturnValue(src as never);
      render(BottomBar);
      expect(screen.getByTestId("conn-icon").getAttribute("data-source")).toBe(src);
    });
  }
  it("shows none without a connection", () => {
    vi.spyOn(store, "source", "get").mockReturnValue(null as never);
    render(BottomBar);
    expect(screen.queryByTestId("conn-icon")).toBeNull();
  });
});
