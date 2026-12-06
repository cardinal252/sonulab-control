// The import / export buttons in the Library's Setlists tab and in Settings > MIDI, and attaching a PDF to a song.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import fx from "../public/tree.json";
import App from "./App.svelte";
import * as api from "./lib/api";
import * as pdfs from "./lib/pdfstore";
import { librarySheet } from "./lib/librarysheet.svelte";
import { store } from "./lib/store.svelte";
import { serializeSetlists } from "./lib/transfer";

const file = (body: string, name: string, size?: number) => {
  const f = new File([body], name);
  if (size) Object.defineProperty(f, "size", { value: size });
  return f;
};
beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  await store.connect("sim");
  store.setEditing(true);
  librarySheet.close();
  vi.spyOn(pdfs, "putPdf").mockResolvedValue("k1");
  vi.spyOn(pdfs, "deletePdf").mockResolvedValue(undefined);
});
afterEach(async () => { cleanup(); librarySheet.close(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("Library > Setlists import and export", () => {
  it("imports files, reports a bad or oversized one, exports one or all, and attaches a PDF", async () => {
    const save = vi.spyOn(api, "saveTextFile").mockResolvedValue("out.json");
    const id = store.createSetlist("Mine");
    store.addToSetlist(id, "Standard Clean Stereo - CR", "Intro");
    render(App);
    librarySheet.show("setlists");
    const input = (await screen.findByTestId("sl-file")) as HTMLInputElement;
    const good = serializeSetlists([{ id: "z", name: "Theirs", items: [{ preset: "A", song: "", note: "" }] }]);
    await fireEvent.change(input, { target: { files: [file(good, "a.json")] } });
    await waitFor(() => expect(store.setlists.lists.map((l) => l.name)).toContain("Theirs"));
    await fireEvent.change(input, { target: { files: [file("nope", "b.json")] } });
    await waitFor(() => expect(document.body.textContent).toMatch(/not a setlist file/));
    await fireEvent.change(input, { target: { files: [file("{}", "big.json", 200_000_000)] } });
    await waitFor(() => expect(document.body.textContent).toMatch(/big\.json is too large/));
    await fireEvent.change(input, { target: { files: [] } });

    await fireEvent.click(screen.getByTestId("sl-export"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await fireEvent.click(screen.getByTestId("sl-export-all"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    save.mockRejectedValueOnce(new Error("disk full"));
    await fireEvent.click(screen.getByTestId("sl-export"));
    await waitFor(() => expect(document.body.textContent).toMatch(/disk full/));

    // the sheet shows the setlist that was imported last ("Theirs"): give its song a PDF, then take it off
    const theirs = () => store.setlists.lists.find((l) => l.name === "Theirs")!;
    const attach = await screen.findByTestId("sl-pdf-input");
    await fireEvent.change(attach, { target: { files: [file("%PDF-1.4 x", "c.pdf")] } });
    await waitFor(() => expect(theirs().items[0].pdf?.name).toBe("c.pdf"));
    await fireEvent.click(await screen.findByTestId("sl-pdf-remove"));
    await waitFor(() => expect(theirs().items[0].pdf).toBeUndefined());
  });
});
