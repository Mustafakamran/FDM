import { invoke } from "@tauri-apps/api/core";

/** What Google Drive / Dropbox report about a file (src-tauri/src/file_facts.rs). */
export interface FileFacts {
  created?: string;
  modifiedBy?: string;
  owner?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  camera?: string;
  takenAt?: string;
  location?: string;
  checksum?: string;
  shared?: boolean;
  description?: string;
  kind?: string;
}

export function fileFacts(accountId: string, path: string, fileId: string): Promise<FileFacts> {
  return invoke<FileFacts>("file_facts", { accountId, path, fileId });
}

/** "3840 × 2160 · 4K", "1080 × 1920 · 1080p vertical", "6000 × 4000 · 24 MP". */
export function resolutionLabel(w: number, h: number): string {
  const base = `${w} × ${h}`;
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  const vertical = h > w ? " vertical" : "";
  // Video sizes by their short side; anything bigger than 8K is a photo - say megapixels.
  if (long <= 8192 && w * h <= 8192 * 4320) {
    const name =
      short >= 4320 ? "8K" : short >= 2160 ? "4K" : short >= 1440 ? "1440p" : short >= 1080 ? "1080p" : short >= 720 ? "720p" : short >= 480 ? "480p" : "";
    const isVideoish = Math.abs(long / short - 16 / 9) < 0.15 || Math.abs(long / short - 17 / 9) < 0.15 || Math.abs(long / short - 2.39) < 0.2;
    if (name && isVideoish) return `${base} · ${name}${vertical}`;
  }
  const mp = Math.round((w * h) / 1_000_000);
  return mp >= 1 ? `${base} · ${mp} MP` : base;
}
