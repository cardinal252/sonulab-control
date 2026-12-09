// Builds small zip files for tests (stored or deflated entries). Not imported by the app.
// A tiny zip writer for the tests: stored (0) or deflated (8) entries, with a central directory.
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const src = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(data); c.close(); } });
  const out = src.pipeThrough(new CompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  for (;;) { const { done, value } = await out.read(); if (done) break; parts.push(value); }
  const r = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of parts) { r.set(x, i); i += x.length; }
  return r;
}
export async function makeZip(files: { name: string; data: Uint8Array; deflate?: boolean; flags?: number }[]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  const w16 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255]);
  const w32 = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
  const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
  for (const f of files) {
    const name = enc.encode(f.name), body = f.deflate ? await deflate(f.data) : f.data, method = f.deflate ? 8 : 0, flags = f.flags ?? 0;
    const local = cat(w32(0x04034b50), w16(20), w16(flags), w16(method), w16(0), w16(0), w32(0), w32(body.length), w32(f.data.length), w16(name.length), w16(0), name, body);
    central.push(cat(w32(0x02014b50), w16(20), w16(20), w16(flags), w16(method), w16(0), w16(0), w32(0), w32(body.length), w32(f.data.length), w16(name.length), w16(0), w16(0), w16(0), w16(0), w32(0), w32(off), name));
    parts.push(local);
    off += local.length;
  }
  const cd = cat(...central);
  return cat(...parts, cd, w32(0x06054b50), w16(0), w16(0), w16(files.length), w16(files.length), w32(cd.length), w32(off), w16(0));
}
