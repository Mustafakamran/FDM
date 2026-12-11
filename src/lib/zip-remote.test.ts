import { afterEach, describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { listRemoteZip } from "./zip-remote";

/** Serve `file` like the app's media server: 206 + Content-Range, at most `cap` bytes per reply. */
function serve(file: Uint8Array, cap = 1 << 30, hideRange = false) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    const r = (init?.headers as Record<string, string> | undefined)?.Range ?? "bytes=0-";
    calls.push(r);
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(r)!;
    const start = Number(a);
    const end = Math.min(file.length - 1, b ? Number(b) : file.length - 1, start + cap - 1);
    return new Response(file.slice(start, end + 1), { status: 206, headers: hideRange ? {} : { "Content-Range": `bytes ${start}-${end}/${file.length}` } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("listRemoteZip", () => {
  it("lists a zip's files and folders from its end, without reading the contents", async () => {
    const big = new Uint8Array(400_000).map((_, i) => (i * 7919) % 256); // incompressible-ish
    const zip = zipSync({
      "Selects/": new Uint8Array(),
      "Selects/A001.mov": [big, { level: 0 }],
      "Notes/brief.txt": strToU8("hello"),
      "__MACOSX/._A001.mov": strToU8("junk"),
      ".DS_Store": strToU8("junk"),
    });
    const calls = serve(zip, 64 * 1024);
    const entries = await listRemoteZip("u", new AbortController().signal);
    expect(entries).toEqual([
      { name: "Selects/", size: 0, isDir: true },
      { name: "Selects/A001.mov", size: 400_000, isDir: false },
      { name: "Notes/brief.txt", size: 5, isDir: false },
    ]);
    // a probe for the size, the tail, the directory - never the 400 KB of data
    expect(calls.length).toBeLessThanOrEqual(4);
    expect(calls.every((c) => !/^bytes=0-$/.test(c))).toBe(true);
  });

  it("reads ZIP64 archives (over 4 GB / 65,535 files)", async () => {
    serve(zip64("Card 1/C0001.MP4", 6_000_000_000));
    const entries = await listRemoteZip("u", new AbortController().signal);
    expect(entries).toEqual([{ name: "Card 1/C0001.MP4", size: 6_000_000_000, isDir: false }]);
  });

  it("lists a zip when Content-Range is hidden (the app's media server), given the size", async () => {
    const zip = zipSync({ "a.txt": strToU8("hi"), "b/c.mov": new Uint8Array(5000) });
    serve(zip, 1 << 30, true);
    const entries = await listRemoteZip("u", new AbortController().signal, zip.length);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "b/c.mov"]);
  });

  it("says when a file isn't a zip", async () => {
    serve(strToU8("not a zip at all, just text ".repeat(20)));
    await expect(listRemoteZip("u", new AbortController().signal)).rejects.toThrow(/isn.t a ZIP/);
  });
});

/** A minimal ZIP64 archive holding one (pretend) huge file: central directory + zip64 records. */
function zip64(name: string, size: number): Uint8Array {
  const n = strToU8(name);
  const cd = new Uint8Array(46 + n.length + 20);
  const c = new DataView(cd.buffer);
  c.setUint32(0, 0x02014b50, true);
  c.setUint32(20, 0xffffffff, true); // compressed size → in zip64 extra
  c.setUint32(24, 0xffffffff, true); // uncompressed size → in zip64 extra
  c.setUint16(28, n.length, true);
  c.setUint16(30, 20, true);
  c.setUint32(42, 0, true);
  cd.set(n, 46);
  c.setUint16(46 + n.length, 0x0001, true);
  c.setUint16(48 + n.length, 16, true);
  c.setBigUint64(50 + n.length, BigInt(size), true); // uncompressed
  c.setBigUint64(58 + n.length, BigInt(size), true); // compressed
  const pad = 100; // stand-in for file data before the directory
  const cdOff = pad;
  const z64Off = cdOff + cd.length;
  const out = new Uint8Array(z64Off + 56 + 20 + 22);
  out.set(cd, cdOff);
  const v = new DataView(out.buffer);
  v.setUint32(z64Off, 0x06064b50, true);
  v.setBigUint64(z64Off + 24, 1n, true);
  v.setBigUint64(z64Off + 32, 1n, true);
  v.setBigUint64(z64Off + 40, BigInt(cd.length), true);
  v.setBigUint64(z64Off + 48, BigInt(cdOff), true);
  const loc = z64Off + 56;
  v.setUint32(loc, 0x07064b50, true);
  v.setBigUint64(loc + 8, BigInt(z64Off), true);
  const eocd = loc + 20;
  v.setUint32(eocd, 0x06054b50, true);
  v.setUint16(eocd + 8, 0xffff, true);
  v.setUint16(eocd + 10, 0xffff, true);
  v.setUint32(eocd + 12, 0xffffffff, true);
  v.setUint32(eocd + 16, 0xffffffff, true);
  return out;
}
