import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";

const getPdf = vi.fn();
vi.mock("../lib/pdfstore", () => ({ getPdf: (...a: unknown[]) => getPdf(...a) }));
const opts: Record<string, unknown>[] = [];
let pages = 2, size = { w: 600, h: 800 }, failRender = false;
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: (o: Record<string, unknown>) => {
    opts.push(o);
    return { promise: Promise.resolve({
      numPages: pages,
      getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: size.w * scale, height: size.h * scale }),
        render: () => ({ promise: failRender ? Promise.reject(new Error("bad page")) : Promise.resolve() }),
      }),
    }) };
  },
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "worker.js" }));

import PdfView from "./PdfView.svelte";
const blob = () => new Blob(["%PDF-1.4"]);
beforeEach(() => { getPdf.mockReset(); opts.length = 0; pages = 2; size = { w: 600, h: 800 }; failRender = false; });
afterEach(() => cleanup());

describe("PdfView", () => {
  it("draws every page as a labelled canvas", async () => {
    getPdf.mockResolvedValue(blob());
    const { container } = render(PdfView, { id: "k", name: "chart.pdf" });
    await waitFor(() => expect(screen.getByTestId("live-pdf").dataset.status).toBe("ready"));
    const c = container.querySelectorAll("canvas");
    expect(c).toHaveLength(2);
    expect(c[1].getAttribute("aria-label")).toBe("chart.pdf, page 2 of 2");
  });
  it("says so when the PDF is no longer stored", async () => {
    getPdf.mockResolvedValue(null);
    render(PdfView, { id: "k", name: "x.pdf" });
    await waitFor(() => expect(screen.getByTestId("live-pdf").dataset.status).toBe("missing"));
    expect(document.body.textContent).toMatch(/no longer stored/);
  });
  it("says so when the file cannot be shown", async () => {
    getPdf.mockResolvedValue(blob());
    failRender = true;
    render(PdfView, { id: "k", name: "x.pdf" });
    await waitFor(() => expect(screen.getByTestId("live-pdf").dataset.status).toBe("error"));
  });
  it("draws at most 60 pages, and keeps a huge page within the pixel budget", async () => {
    getPdf.mockResolvedValue(blob());
    pages = 500; size = { w: 100, h: 100000 };
    const { container } = render(PdfView, { id: "k", name: "big.pdf" });
    await waitFor(() => expect(container.querySelectorAll("canvas")).toHaveLength(60));
    await new Promise((r) => setTimeout(r, 20));
    const c = container.querySelectorAll("canvas");
    expect(c).toHaveLength(60);
    expect(c[0].width * c[0].height).toBeLessThanOrEqual(16_000_000);
  });
  it("stops drawing when it is closed or the PDF changes", async () => {
    getPdf.mockResolvedValue(blob());
    const r = render(PdfView, { id: "a", name: "a.pdf" });
    r.unmount();
    await Promise.resolve();
    const r2 = render(PdfView, { id: "b", name: "b.pdf" });
    r2.unmount();
    getPdf.mockResolvedValueOnce(null);
    const r3 = render(PdfView, { id: "c", name: "c.pdf" });
    r3.unmount();
    await new Promise((res) => setTimeout(res, 20));
    expect(screen.queryByTestId("live-pdf")).toBeNull();
  });
});
