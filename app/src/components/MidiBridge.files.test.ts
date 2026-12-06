// MIDI bridge rules files (export and import buttons), with the desktop shell mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../../public/tree.json";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string) => (cmd === "bridge_ports" ? ["Port A"] : undefined)) }));
import * as api from "../lib/api";
import { store } from "../lib/store.svelte";
import { serializeBridgeRules } from "../lib/transfer";
import MidiBridge from "./MidiBridge.svelte";

const file = (body: string, name: string, size?: number) => {
  const f = new File([body], name);
  if (size) Object.defineProperty(f, "size", { value: size });
  return f;
};
beforeEach(async () => {
  localStorage.clear();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
});
afterEach(async () => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear();
});
describe("MIDI bridge rules files", () => {
  it("imports, rejects and exports rules", async () => {
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("rules.json");
    await store.setBridgeRules([{ channel: null, cc: 5, target: "root\\app\\reverb\\mix", min: 0, max: 100 }]);
    render(MidiBridge);
    const input = (await screen.findByTestId("bridge-file")) as HTMLInputElement;
    await fireEvent.change(input, { target: { files: [file(serializeBridgeRules([{ channel: 2, cc: 9, target: "root\\app\\reverb\\mix", min: 0, max: 50 }]), "r.json")] } });
    await waitFor(() => expect(store.bridgeRules.map((r) => r.cc)).toContain(9));
    await fireEvent.change(input, { target: { files: [file("nope", "bad.json")] } });
    await waitFor(() => expect(screen.getByTestId("bridge-error").textContent).toMatch(/not a MIDI bridge rules file/));
    await fireEvent.change(input, { target: { files: [file("{}", "big.json", 9_000_000)] } });
    await waitFor(() => expect(screen.getByTestId("bridge-error").textContent).toMatch(/too large/));
    await fireEvent.change(input, { target: { files: [] } });
    await fireEvent.click(screen.getByTestId("bridge-export"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    save.mockRejectedValueOnce("plain failure");
    await fireEvent.click(screen.getByTestId("bridge-export"));
    await waitFor(() => expect(screen.getByTestId("bridge-error").textContent).toMatch(/plain failure/));
  });
});
