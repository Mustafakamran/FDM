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

/** Any picture the window can show, as a PNG small enough to send. */
export async function asPng(file: File): Promise<Picture> {
  const from = URL.createObjectURL(file);
  try {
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
      if ((url.length - url.indexOf(",")) * 0.75 <= MAX_BYTES) return { name: pngName(file.name), url };
    }
    throw new Error("This picture is too large to send.");
  } finally {
    URL.revokeObjectURL(from);
  }
}
