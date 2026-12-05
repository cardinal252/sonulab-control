import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import fx from "../../public/tree.json";
import App from "../App.svelte";
import { store } from "../lib/store.svelte";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
});
afterEach(async () => {
  cleanup();
  await store.disconnect();
  vi.unstubAllGlobals();
});

async function openDevice() {
  render(App);
  await fireEvent.click(screen.getByTestId("connect-demo"));
  await screen.findByTestId("chain");
  await fireEvent.click(screen.getByTestId("open-settings"));
  await screen.findByTestId("settings");
  await fireEvent.click(within(screen.getByRole("navigation", { name: "Settings sections" })).getByText("Device"));
  return screen.findByTestId("wifi-card");
}
const input = (id: string) => screen.getByTestId(id) as HTMLInputElement;

describe("Wi-Fi card (Settings, Device)", () => {
  it("starts not connected, hides the password and cannot join without a name", async () => {
    await openDevice();
    expect(screen.getByTestId("wifi-status").textContent).toBe("Not connected");
    expect(input("wifi-password").type).toBe("password");
    expect((screen.getByTestId("wifi-join") as HTMLButtonElement).disabled).toBe(true);
  });
  it("joins in the demo, then clears the password and shows Connected", async () => {
    await openDevice();
    await fireEvent.input(input("wifi-ssid"), { target: { value: "Home" } });
    await fireEvent.input(input("wifi-password"), { target: { value: "correct horse" } });
    await fireEvent.click(screen.getByTestId("wifi-join"));
    await waitFor(() => expect(screen.getByTestId("wifi-status").textContent).toBe("Connected"));
    expect(input("wifi-password").value).toBe("");
  });
  it("explains a bad password and stays not connected", async () => {
    await openDevice();
    await fireEvent.input(input("wifi-ssid"), { target: { value: "Home" } });
    await fireEvent.input(input("wifi-password"), { target: { value: "short" } });
    await fireEvent.click(screen.getByTestId("wifi-join"));
    expect((await screen.findByTestId("wifi-error")).textContent).toContain("8 to 63");
    expect(screen.getByTestId("wifi-status").textContent).toBe("Not connected");
  });
  it("is allowed on a real connection too (confirmed on the pedal)", async () => {
    await openDevice();
    store.source = "usb";
    await fireEvent.input(input("wifi-ssid"), { target: { value: "Home" } });
    await fireEvent.input(input("wifi-password"), { target: { value: "correct horse" } });
    await fireEvent.click(screen.getByTestId("wifi-join"));
    await waitFor(() => expect(screen.getByTestId("wifi-status").textContent).toBe("Connected"));
    expect(store.notice).toBe("");
  });
});
