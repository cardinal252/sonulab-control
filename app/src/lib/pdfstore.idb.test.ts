import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deletePdf, getPdf, pdfToBase64, putPdf } from "./pdfstore";

// A tiny in-memory IndexedDB: just what pdfstore uses (open, one object store, put/get/delete in a transaction).
let data: Map<string, unknown>;
let fail: "" | "open" | "tx" | "abort";
let closed: number;
function fakeIndexedDB() {
  return {
    open() {
      const req: any = {};
      queueMicrotask(() => {
        if (fail === "open") { req.error = new Error("blocked"); req.onerror?.(); return; }
        const db = {
          createObjectStore() {},
          close() { closed++; },
          transaction() {
            const tx: any = {};
            tx.objectStore = () => ({
              put(v: unknown, k: string) { return op(() => data.set(k, v)); },
              get(k: string) { return op(() => data.get(k)); },
              delete(k: string) { return op(() => data.delete(k)); },
            });
            const op = (f: () => unknown) => {
              const r: any = {};
              queueMicrotask(() => {
                if (fail === "tx") { tx.error = new Error("quota"); tx.onerror?.(); return; }
                if (fail === "abort") { tx.error = new Error("aborted"); tx.onabort?.(); return; }
                r.result = f(); tx.oncomplete?.();
              });
              return r;
            };
            return tx;
          },
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}
beforeEach(() => { data = new Map(); fail = ""; closed = 0; vi.stubGlobal("indexedDB", fakeIndexedDB()); });
afterEach(() => vi.unstubAllGlobals());

describe("pdf storage", () => {
  it("keeps, returns and deletes a PDF, and closes the database each time", async () => {
    const id = await putPdf(new Blob(["%PDF-1.4 hi"]));
    expect(id).toBeTruthy();
    expect(await getPdf(id!)).toBeInstanceOf(Blob);
    expect(await getPdf("nope")).toBeNull();
    await deletePdf(id!);
    expect(await getPdf(id!)).toBeNull();
    expect(closed).toBe(5);
  });
  it("turns a PDF into base64, or null when it is gone", async () => {
    const id = (await putPdf(new Blob(["%PDF-1.4 hi"])))!;
    expect(await pdfToBase64(id)).toBe(btoa("%PDF-1.4 hi"));
    expect(await pdfToBase64("gone")).toBeNull();
    const big = (await putPdf(new Blob([new Uint8Array(70_000).fill(65)])))!;
    expect((await pdfToBase64(big))!.length).toBe(Math.ceil(70_000 / 3) * 4);
  });
  it("degrades quietly when storage is blocked, full or missing", async () => {
    fail = "open";
    expect(await putPdf(new Blob(["x"]))).toBeNull();
    expect(await getPdf("a")).toBeNull();
    await deletePdf("a");
    fail = "tx";
    expect(await putPdf(new Blob(["x"]))).toBeNull();
    fail = "abort";
    expect(await getPdf("a")).toBeNull();
    fail = "";
    vi.stubGlobal("indexedDB", undefined);
    expect(await putPdf(new Blob(["x"]))).toBeNull();
    await deletePdf("a");
  });
});
