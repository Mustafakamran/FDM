import { useEffect, useMemo, useState, type ReactNode } from "react";
import DOMPurify from "dompurify";
import { docTooBig, isCodeLike, prettyJson, sheetRows, TEXT_BYTES, type DocKind } from "../lib/doc-preview";
import { extOf } from "../lib/review";
import { formatBytes } from "../lib/format";
import type { Project } from "../lib/timeline/project";
import { loadProject } from "../lib/timeline/load";
import { ProjectView } from "./ProjectView";
import { fetchAll } from "../lib/waveform-load";

type Loaded =
  | { kind: "docx"; html: string }
  | { kind: "sheet"; sheets: { name: string; rows: string[][]; cols: number; moreRows: boolean; moreCols: boolean }[] }
  | { kind: "text"; text: string; cut: boolean }
  | { kind: "font"; family: string }
  | { kind: "project"; project: Project };

/**
 * In-app viewer for documents: Word pages, spreadsheet / CSV tables, text and code, and font
 * samples. The file comes from the local stream URL (same as video); the libraries load only
 * when a document is opened. Anything shown as HTML is sanitised first - these are other
 * people's files.
 */
export function DocViewer({
  url,
  name,
  size,
  kind,
  loading,
  failed,
}: {
  url: string;
  name: string;
  size: number;
  kind: DocKind;
  loading: ReactNode;
  failed: (message: string) => ReactNode;
}) {
  const [doc, setDoc] = useState<Loaded | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setDoc(null);
    setErr("");
    if (docTooBig(kind, size)) {
      setErr(`This file is ${formatBytes(size)} - too big to preview here. Download it to open it in its app.`);
      return;
    }
    const ac = new AbortController();
    (async () => {
      try {
        if (kind === "font") {
          const family = `fdm-preview-${Math.random().toString(36).slice(2)}`;
          const face = new FontFace(family, `url(${JSON.stringify(url)})`);
          await face.load();
          document.fonts.add(face);
          setDoc({ kind, family });
          return;
        }
        // Text: only the start of the file (a byte range), so a huge log still opens at once.
        // Everything else whole - range by range, since the media server sends a few MB per reply.
        let buf: ArrayBuffer;
        if (kind === "text") {
          const res = await fetch(url, { signal: ac.signal, headers: { Range: `bytes=0-${TEXT_BYTES - 1}` } });
          if (!res.ok && res.status !== 206) throw new Error(`The file couldn't be read (${res.status}).`);
          buf = await res.arrayBuffer();
        } else {
          const bytes = await fetchAll(url, ac.signal, Number.MAX_SAFE_INTEGER, size);
          buf = (bytes ?? new Uint8Array()).buffer as ArrayBuffer;
        }
        if (kind === "text") {
          const raw = new TextDecoder("utf-8", { fatal: false }).decode(buf);
          // Cut short only when the read hit the limit (sizes in listings can be approximate).
          const cut = buf.byteLength >= TEXT_BYTES && size > buf.byteLength;
          setDoc({ kind, text: extOf(name) === "json" && !cut ? prettyJson(raw) : raw, cut });
        } else if (kind === "project") {
          try {
            setDoc({ kind, project: await loadProject(name, buf.slice(0)) });
          } catch (e) {
            // A plain .xml that isn't a timeline: show it as text instead.
            if (extOf(name) !== "xml") throw e;
            const raw = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, TEXT_BYTES));
            setDoc({ kind: "text", text: raw, cut: buf.byteLength > TEXT_BYTES });
          }
        } else if (kind === "docx") {
          const mammoth = await import("mammoth");
          const out = await mammoth.convertToHtml({ arrayBuffer: buf });
          const html = DOMPurify.sanitize(out.value, { FORBID_TAGS: ["style", "form", "input", "iframe"], FORBID_ATTR: ["style"] });
          setDoc({ kind, html });
        } else {
          const XLSX = await import("xlsx");
          const wb = XLSX.read(buf, { type: "array", dense: true, sheetRows: 1001, cellDates: true });
          const sheets = wb.SheetNames.slice(0, 30).map((n) => {
            const raw = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: false, blankrows: false, defval: "" });
            return { name: n, ...sheetRows(raw) };
          });
          setDoc({ kind, sheets });
        }
      } catch (e) {
        if (!ac.signal.aborted) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => ac.abort();
  }, [url, name, size, kind]);

  if (err) return <>{failed(err)}</>;
  if (!doc) return <>{loading}</>;
  if (doc.kind === "docx") return <DocxPage html={doc.html} />;
  if (doc.kind === "sheet") return <SheetView sheets={doc.sheets} />;
  if (doc.kind === "font") return <FontSample family={doc.family} name={name} />;
  if (doc.kind === "project") return <ProjectView project={doc.project} />;
  return <TextView text={doc.text} cut={doc.cut} mono={isCodeLike(name)} />;
}

/** Links in a document never navigate the app. */
function stopLinks(e: React.MouseEvent) {
  if ((e.target as HTMLElement).closest("a")) e.preventDefault();
}

function DocxPage({ html }: { html: string }) {
  return (
    <div className="doc-scroll animate-fade" onClick={stopLinks}>
      <article className="doc-page" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function SheetView({ sheets }: { sheets: { name: string; rows: string[][]; cols: number; moreRows: boolean; moreCols: boolean }[] }) {
  const [at, setAt] = useState(0);
  const s = sheets[Math.min(at, sheets.length - 1)];
  const letters = useMemo(() => Array.from({ length: s?.cols ?? 0 }, (_, i) => colName(i)), [s?.cols]);
  if (!s) return null;
  return (
    <div className="sheet-wrap animate-fade">
      <div className="sheet-scroll">
        {s.rows.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--mut)]">This sheet is empty.</div>
        ) : (
          <table className="sheet">
            <thead>
              <tr>
                <th className="sheet-corner" />
                {letters.map((l) => (
                  <th key={l}>{l}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r, i) => (
                <tr key={i}>
                  <th>{i + 1}</th>
                  {r.map((c, j) => (
                    <td key={j} title={c.length > 40 ? c : undefined}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="sheet-foot">
        {sheets.length > 1 && (
          <div className="seg">
            {sheets.map((sh, i) => (
              <button key={sh.name} className={i === at ? "on" : ""} onClick={() => setAt(i)}>
                {sh.name}
              </button>
            ))}
          </div>
        )}
        <span className="ml-auto text-[11.5px] text-[var(--mut)]">
          {s.moreRows ? "Showing the first 1,000 rows" : `${s.rows.length.toLocaleString()} rows`}
          {s.moreCols ? " · first 60 columns" : ""}
        </span>
      </div>
    </div>
  );
}

function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function TextView({ text, cut, mono }: { text: string; cut: boolean; mono: boolean }) {
  return (
    <div className="doc-scroll animate-fade">
      <pre className={`doc-text ${mono ? "is-mono" : ""}`}>
        {text}
        {cut && <span className="doc-cut">{"\n\n"}Showing the start of this file. Download it to see the rest.</span>}
      </pre>
    </div>
  );
}

function FontSample({ family, name }: { family: string; name: string }) {
  const sizes = [56, 36, 24, 16];
  return (
    <div className="doc-scroll animate-fade">
      <div className="doc-page font-sample" style={{ fontFamily: `"${family}"` }}>
        <div className="font-name">{name.replace(/\.[^.]+$/, "")}</div>
        {sizes.map((px) => (
          <p key={px} style={{ fontSize: px }}>
            The quick brown fox jumps over the lazy dog
          </p>
        ))}
        <p style={{ fontSize: 20 }}>ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 &amp; ! ? @ #</p>
      </div>
    </div>
  );
}
