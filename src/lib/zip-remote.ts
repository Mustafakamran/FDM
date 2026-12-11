import { fetchRange } from "./waveform-load";
import type { ArchiveEntry } from "./tauri/commands";

/**
 * List a ZIP in the cloud without downloading it. A ZIP keeps its table of contents (the "central
 * directory") at the end, so this reads only the last few KB to find it, then the directory itself:
 * a 50 GB zip of footage costs a few small requests. ZIP64 (over 4 GB or 65,535 entries) included.
 */

const EOCD = 0x06054b50;
const Z64_LOCATOR = 0x07064b50;
const Z64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
/** The end record is 22 bytes plus a comment of up to 64 KB. */
const TAIL = 22 + 65535 + 20;
/** A directory past this is unreasonable for a preview (hundreds of thousands of entries). */
const MAX_DIR = 64 * 1024 * 1024;

/** Bytes [start, end] (inclusive), joined from as many range replies as the server needs. */
async function span(url: string, start: number, end: number, signal: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(end - start + 1);
  let at = start;
  while (at <= end) {
    const { bytes } = await fetchRange(url, at, end, signal);
    if (!bytes.length) break;
    out.set(bytes.subarray(0, end - at + 1), at - start);
    at += bytes.length;
  }
  if (at <= end) throw new Error("The archive ended early.");
  return out;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v: DataView, o: number) => Number(v.getBigUint64(o, true));

/** Entries in the zip at `url` (folders included, macOS junk left out), in directory order. */
export async function listRemoteZip(url: string, signal: AbortSignal, size?: number): Promise<ArchiveEntry[]> {
  // The size from the listing when known (the media server's Content-Range is often unreadable).
  const total = size && size > 0 ? size : (await fetchRange(url, 0, 0, signal)).total;
  const tailStart = Math.max(0, total - TAIL);
  const tail = await span(url, tailStart, total - 1, signal);
  const tv = view(tail);

  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === EOCD) {
      e = i;
      break;
    }
  }
  if (e < 0) throw new Error("This file isn't a ZIP archive (or it's damaged).");

  let count = tv.getUint16(e + 10, true);
  let dirSize = tv.getUint32(e + 12, true);
  let dirOff = tv.getUint32(e + 16, true);
  if (count === 0xffff || dirSize === 0xffffffff || dirOff === 0xffffffff) {
    // ZIP64: a locator just before the end record points at the 64-bit end record.
    const l = e - 20;
    if (l < 0 || tv.getUint32(l, true) !== Z64_LOCATOR) throw new Error("This ZIP64 archive is missing its locator.");
    const z64At = u64(tv, l + 8);
    const z = z64At >= tailStart ? tail.subarray(z64At - tailStart, z64At - tailStart + 56) : await span(url, z64At, z64At + 55, signal);
    const zv = view(z);
    if (zv.getUint32(0, true) !== Z64_EOCD) throw new Error("This ZIP64 archive is damaged.");
    count = u64(zv, 32);
    dirSize = u64(zv, 40);
    dirOff = u64(zv, 48);
  }
  if (dirSize > MAX_DIR) throw new Error("This archive lists too many files to preview. Download it to open it.");
  if (!dirSize) return [];

  const dir = dirOff >= tailStart && dirOff + dirSize <= total ? tail.subarray(dirOff - tailStart, dirOff - tailStart + dirSize) : await span(url, dirOff, dirOff + dirSize - 1, signal);
  const dv = view(dir);
  const utf8 = new TextDecoder("utf-8", { fatal: false });
  const out: ArchiveEntry[] = [];
  let o = 0;
  for (let k = 0; k < count && o + 46 <= dir.length; k++) {
    if (dv.getUint32(o, true) !== CENTRAL) break;
    const nameLen = dv.getUint16(o + 28, true);
    const extraLen = dv.getUint16(o + 30, true);
    const commentLen = dv.getUint16(o + 32, true);
    let size = dv.getUint32(o + 24, true);
    const name = utf8.decode(dir.subarray(o + 46, o + 46 + nameLen));
    if (size === 0xffffffff) {
      // The real size is in the ZIP64 extra field (uncompressed size comes first).
      let x = o + 46 + nameLen;
      const end = x + extraLen;
      while (x + 4 <= end) {
        const id = dv.getUint16(x, true);
        const len = dv.getUint16(x + 2, true);
        if (id === 0x0001 && len >= 8) {
          size = u64(dv, x + 4);
          break;
        }
        x += 4 + len;
      }
    }
    o += 46 + nameLen + extraLen + commentLen;
    const base = name.replace(/\/$/, "").split("/").pop() ?? "";
    if (name.startsWith("__MACOSX/") || base === ".DS_Store") continue;
    out.push({ name, size: name.endsWith("/") ? 0 : size, isDir: name.endsWith("/") });
  }
  return out;
}
