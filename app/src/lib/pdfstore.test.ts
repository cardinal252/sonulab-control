import { describe, expect, it } from "vitest";
import { PDF_MAX_BYTES, pdfProblem } from "./pdfstore";
import { loadSetlists, saveSetlists } from "./library";

describe("pdfProblem", () => {
  it("accepts a PDF by content", async () => {
    expect(await pdfProblem(new Blob(["%PDF-1.7\n..."]))).toBeNull();
  });
  it("rejects non-PDFs, empty files and oversized files", async () => {
    expect(await pdfProblem(new Blob(["hello"]))).toMatch(/not a PDF/);
    expect(await pdfProblem(new Blob([]))).toMatch(/empty/);
    expect(await pdfProblem({ size: PDF_MAX_BYTES + 1 } as Blob)).toMatch(/larger/);
  });
});

describe("setlist pdf references", () => {
  it("survive save and load, and bad references are dropped", () => {
    const st = { lists: [{ id: "a", name: "Gig", items: [{ preset: "P", note: "", song: "S", pdf: { id: "k1", name: "chart.pdf", size: 10 } }, { preset: "Q", note: "", song: "", pdf: { id: 5 } as any }] }], active: null };
    saveSetlists("dev", st);
    const back = loadSetlists("dev");
    expect(back.lists[0].items[0].pdf).toEqual({ id: "k1", name: "chart.pdf", size: 10 });
    expect(back.lists[0].items[1].pdf).toBeUndefined();
  });
});
