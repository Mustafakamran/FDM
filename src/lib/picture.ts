import { invoke } from "@tauri-apps/api/core";
import { pickOpen } from "../store/file-picker";

/** A picture ready to post: a PNG, as a data URL. */
export interface Picture { name: string; url: string }

/** What Notion's side of FDM takes at most. */
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_SIDE = 4096;

/** The picture in what was pasted, if that's what it is. Copied table cells carry a picture of themselves beside their text: those stay text. Pure. */
export function pastedPicture(data: Pick<DataTransfer, "files" | "getData"> | null): File | null {
  const file = [...(data?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (!file) return null;
  const words = data!.getData("text/html").replace(/<style[\s\S]*?<\/style>|<[^>]*>/gi, "").trim();
  return words ? null : file;
}

/** "IMG 2041.jpeg" -> "IMG 2041.png"; a bare screenshot gets a plain name. Pure. */
export function pngName(name: string): string {
  const base = name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} &+._-]/gu, "").trim().slice(0, 80);
  return `${!base || base === "image" ? "Picture" : base}.png`;
}

/** Choose a picture in FDM's own file browser. Null when nothing was chosen. */
export async function pickPicture(): Promise<Picture | null> {
  const path = (await pickOpen({ title: "Attach a picture", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic"], confirmLabel: "Attach", purpose: "picture" }))?.[0];
  if (!path) return null;
  const url = await invoke<string | null>("local_image_preview", { path });
  if (!url) throw new Error("FDM can't read this picture. Try a PNG or JPEG under 25 MB.");
  return toPng(url, path.split(/[\\/]/).pop() ?? "");
}

/** A pasted picture, as a PNG small enough to send. */
export async function asPng(file: File): Promise<Picture> {
  const from = URL.createObjectURL(file);
  try {
    return await toPng(from, file.name);
  } finally {
    URL.revokeObjectURL(from);
  }
}

/** Any picture the window can show, as a PNG small enough to send. */
async function toPng(from: string, name: string): Promise<Picture> {
  const img = new Image();
  await new Promise<void>((ok, no) => {
    img.onload = () => ok();
    img.onerror = () => no(new Error("FDM can't read this picture. Try a PNG or JPEG."));
    img.src = from;
  });
  // A big photo is much larger as a PNG: smaller steps until it fits.
  for (let side = MAX_SIDE; side >= 1000; side = Math.round(side * 0.7)) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/png");
    if ((url.length - url.indexOf(",")) * 0.75 <= MAX_BYTES) return { name: pngName(name), url };
  }
  throw new Error("This picture is too large to send.");
}
