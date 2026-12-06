// PDFs attached to setlist songs (charts, lyrics). The bytes live in IndexedDB on this device (localStorage is far
// too small for them); the setlist only keeps a small reference. Never sent anywhere. Every function degrades to a
// no-op / null when IndexedDB is missing or blocked, so the rest of the UI keeps working.
import { newId } from "./library";

/** Largest PDF accepted (a scanned chart can be a few MB; this keeps device storage sane). */
export const PDF_MAX_BYTES = 25_000_000;
const DB = "stomp-pdfs", STORE = "pdfs";

/** Why a file is not acceptable, or null. Checks the content, not just the name: a file is data, not to be trusted. */
export async function pdfProblem(file: Blob): Promise<string | null> {
  if (file.size === 0) return "That file is empty.";
  if (file.size > PDF_MAX_BYTES) return `That PDF is larger than ${PDF_MAX_BYTES / 1_000_000} MB.`;
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const text = String.fromCharCode(...head);
  return text.includes("%PDF-") ? null : "That file is not a PDF.";
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexedDB"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = f(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

/** Store a PDF; returns its id, or null if the device would not keep it. */
export async function putPdf(file: Blob): Promise<string | null> {
  const id = newId();
  try { await run("readwrite", (s) => s.put(file, id)); return id; } catch { return null; }
}
export async function getPdf(id: string): Promise<Blob | null> {
  try { return ((await run("readonly", (s) => s.get(id))) as Blob | undefined) ?? null; } catch { return null; }
}
export async function deletePdf(id: string): Promise<void> {
  try { await run("readwrite", (s) => s.delete(id)); } catch { /* nothing to clean up */ }
}

/** A stored PDF as base64 text (for a setlist file), or null if it is gone. */
export async function pdfToBase64(id: string): Promise<string | null> {
  const blob = await getPdf(id);
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
