import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { store } from "../lib/store.svelte";
import BottomBar from "./BottomBar.svelte";

afterEach(() => { cleanup(); vi.restoreAllMocks(); store.looked = { found: [], checked: false, bluetooth: false }; store.supportedSources = ["usb", "ble", "wifi"]; });

const as = (src: string | null) => vi.spyOn(store, "source", "get").mockReturnValue(src as never);

describe("BottomBar transport controls", () => {
  for (const src of ["usb", "ble", "wifi"]) {
    it(`marks ${src} as in use, with a word as well as colour`, () => {
      as(src);
      render(BottomBar);
      expect(screen.getByTestId("conn-icon").getAttribute("data-source")).toBe(src);
      const b = screen.getByTestId(`transport-${src}`);
      expect(b.getAttribute("data-state")).toBe("active");
      expect(b.getAttribute("aria-label")).toMatch(/in use/);
      expect((b as HTMLButtonElement).disabled).toBe(true);
    });
  }
  it("shows none without a connection", () => {
    as(null);
    render(BottomBar);
    expect(screen.queryByTestId("conn-icon")).toBeNull();
  });
  it("shows USB as available without touching the active Wi-Fi control", () => {
    as("wifi");
    store.looked = { found: [{ source: "usb", name: "StompStation PRO", address: "/dev/cu.x" }], checked: true, bluetooth: false };
    render(BottomBar);
    expect(screen.getByTestId("transport-usb").getAttribute("data-state")).toBe("available");
    expect(screen.getByTestId("transport-wifi").getAttribute("data-state")).toBe("active");
    expect((screen.getByTestId("transport-usb") as HTMLButtonElement).disabled).toBe(false);
  });
  it("says a missing USB data connection may be a power-only cable, and an unsupported one is not clickable", () => {
    as("wifi");
    store.supportedSources = ["wifi", "ble"];
    store.looked = { found: [], checked: true, bluetooth: true };
    render(BottomBar);
    expect(screen.getByTestId("transport-usb").getAttribute("data-state")).toBe("unsupported");
    store.supportedSources = ["usb", "wifi", "ble"];
  });
  it("explains an unplugged or charge-only USB cable", () => {
    as("wifi");
    store.looked = { found: [], checked: true, bluetooth: true };
    render(BottomBar);
    const b = screen.getByTestId("transport-usb");
    expect(b.getAttribute("data-state")).toBe("unavailable");
    expect(b.getAttribute("title")).toMatch(/charge-only/);
    expect((b as HTMLButtonElement).disabled).toBe(true);
  });
  it("switches only on a click", async () => {
    as("wifi");
    store.looked = { found: [{ source: "usb", name: "n", address: "/dev/cu.x" }], checked: true, bluetooth: false };
    const sw = vi.spyOn(store, "switchTo").mockResolvedValue();
    render(BottomBar);
    expect(sw).not.toHaveBeenCalled();
    screen.getByTestId("transport-usb").click();
    expect(sw).toHaveBeenCalledWith("usb");
  });
});
