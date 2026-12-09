// A small zip reader for importing files from an archive. No dependency: it reads the central directory and
// inflates with the browser's own DecompressionStream. Only stored and deflated entries are read; encrypted entries
// and zip64 archives are not. Limits keep a hostile archive from using up memory.
export interface ZipEntry { name: string; data: Uint8Array }
export interface ZipRead { entries: ZipEntry[]; skipped: string[] }

export const ZIP_MAX_ENTRIES = 20_000;
export const ZIP_MAX_FILE = 100_000_000;
export const ZIP_MAX_TOTAL = 1_073_741_824;

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

async function inflateRaw(bytes: Uint8Array, limit: number): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes); c.close(); } });
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { void reader.cancel(); throw new Error("too large"); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The file name of an entry (the last path component, so no entry can name a place outside where it is used), or
 *  "" for a folder, macOS resource-fork debris or a hidden `._` file. */
export function entryName(path: string): string {
  if (/(^|[\\/])__MACOSX([\\/]|$)/.test(path)) return "";
  const last = path.split(/[\\/]/).pop() ?? "";
  return last.startsWith("._") ? "" : last;
}

/** Read the entries of a zip whose file name passes `want` (given the last path component). Entries that cannot be
 *  read (encrypted, an unknown method, too big, damaged) are listed in `skipped` rather than failing the archive. */
export async function readZip(buf: Uint8Array, want: (name: string) => boolean): Promise<ZipRead> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (u32(v, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = u16(v, eocd + 10), cdOffset = u32(v, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error("zip64 archives are not supported");
  if (count > ZIP_MAX_ENTRIES) throw new Error("too many entries");
  const entries: ZipEntry[] = [], skipped: string[] = [];
  const dec = new TextDecoder();
  let total = 0, p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || u32(v, p) !== 0x02014b50) throw new Error("damaged zip file");
    const flags = u16(v, p + 8), method = u16(v, p + 10), csize = u32(v, p + 20), usize = u32(v, p + 24);
    const nameLen = u16(v, p + 28), extraLen = u16(v, p + 30), commentLen = u16(v, p + 32), local = u32(v, p + 42);
    const path = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const name = entryName(path);
    if (!name || path.endsWith("/") || !want(name)) continue;
    try {
      if (flags & 1) throw new Error("encrypted");
      if (usize > ZIP_MAX_FILE) throw new Error("too large");
      if (local + 30 > buf.length || u32(v, local) !== 0x04034b50) throw new Error("damaged");
      const start = local + 30 + u16(v, local + 26) + u16(v, local + 28);
      if (start + csize > buf.length) throw new Error("damaged");
      const raw = buf.subarray(start, start + csize);
      const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw, ZIP_MAX_FILE) : (() => { throw new Error("method"); })();
      total += data.length;
      if (total > ZIP_MAX_TOTAL) throw new Error("too large");
      entries.push({ name, data });
    } catch { skipped.push(name); }
  }
  return { entries, skipped };
}

export interface TextFile { name: string; text: () => Promise<string> }
export interface PickedFile extends TextFile { arrayBuffer: () => Promise<ArrayBuffer> }

/** Turn picked files into text files: a `.zip` becomes the `.json` files inside it (named "zip: file"), anything else
 *  passes through. `unreadable` names the zips that could not be opened and the entries inside them that could not be read. */
export async function expandJsonFiles(files: PickedFile[]): Promise<{ files: TextFile[]; unreadable: string[] }> {
  const out: TextFile[] = [], unreadable: string[] = [];
  for (const f of files) {
    if (!/\.zip$/i.test(f.name)) { out.push(f); continue; }
    try {
      const z = await readZip(new Uint8Array(await f.arrayBuffer()), (n) => /\.json$/i.test(n));
      for (const e of z.entries) out.push({ name: `${f.name}: ${e.name}`, text: async () => new TextDecoder().decode(e.data) });
      for (const n of z.skipped) unreadable.push(`${f.name}: ${n}`);
      if (!z.entries.length && !z.skipped.length) unreadable.push(f.name);
    } catch { unreadable.push(f.name); }
  }
  return { files: out, unreadable };
}
