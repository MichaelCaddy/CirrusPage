import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaItem, MediaKind, Site } from "../../shared/types";
import { api, errorMessage } from "../api";

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
const isImage = (file: File) => IMAGE_ACCEPT.split(",").includes(file.type);

const HINT: Record<MediaKind, string> = {
  image: "PNG, JPEG, WebP or GIF, up to 10 MB.",
  file:
    "Images (PNG, JPEG, WebP or GIF) up to 10 MB, or any other file up to 100 MB. PDFs open in the browser; " +
    "other files such as Word, Excel, zip or installers download when visitors click them.",
};

/** A file's name as uploaded, without the random suffix that keeps names apart. */
export const displayName = (file: string) => file.replace(/-[0-9a-f]{8}(\.\w+)$/i, "$1");

/** The file type shown on a tile, e.g. PDF, DOCX, ZIP. */
const typeLabel = (file: string) => (/\.(\w+)$/.exec(file)?.[1] ?? "file").toUpperCase().slice(0, 5);

function FileTile({ file }: { file: string }) {
  return (
    <span className="doctile">
      <span className="docicon" aria-hidden="true">{typeLabel(file)}</span>
      <span className="docname">{displayName(file)}</span>
    </span>
  );
}

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

interface GridProps {
  site: Site;
  /** "image" shows and accepts only images. "file" (the default) shows and accepts anything. */
  kind?: MediaKind;
  /** When set, clicking a file chooses it rather than selecting it for management. */
  onPick?: (item: MediaItem) => void;
}

function MediaGrid({ site, kind, onPick }: GridProps) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [selected, setSelected] = useState<MediaItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api.listMedia().then(setItems), []);
  const shown = kind === "image" ? items?.filter((i) => i.kind === "image") : items;

  useEffect(() => {
    load().catch((e) => setError(errorMessage(e, "Could not load media")));
  }, [load]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        if (kind === "image" && !isImage(file)) throw new Error(`${file.name} isn't an image. ${HINT.image}`);
        await api.uploadMedia(file);
      }
      await load();
    } catch (err) {
      setError(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove(item: MediaItem) {
    const what = item.kind === "image"
      ? "image? Pages using it will show a broken image."
      : "file? Links to it will stop working.";
    if (!confirm(`Permanently delete this ${what}`)) return;
    try {
      await api.deleteMedia(item.file);
      setSelected(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Could not delete the file"));
    }
  }

  return (
    <div
      className={`dropzone ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files); }}
    >
      <div className="bulkbar">
        <button className="primary" disabled={busy} onClick={() => fileInput.current?.click()}>
          {busy ? "Uploading…" : kind === "image" ? "Upload images" : "Upload files"}
        </button>
        <span className="muted">or drag files here. {HINT[kind ?? "file"]}</span>
        <input ref={fileInput} type="file" hidden multiple accept={kind === "image" ? IMAGE_ACCEPT : undefined} onChange={(e) => upload(e.target.files)} />
      </div>
      {error && <p role="alert" className="notice error">{error}</p>}
      {items === null && <p className="muted">Loading…</p>}
      {shown?.length === 0 && <p className="muted">{kind === "image" ? "No images yet." : "No files yet."}</p>}
      <div className="mediagrid">
        {shown?.map((item) => (
          <button
            key={item.file}
            type="button"
            className={`thumb ${selected?.file === item.file ? "selected" : ""}`}
            onClick={() => (onPick ? onPick(item) : setSelected(item))}
          >
            {item.kind === "image" ? <img src={item.url} alt={item.file} loading="lazy" /> : <FileTile file={item.file} />}
          </button>
        ))}
      </div>
      {selected && !onPick && (
        <div className="panel mediadetail">
          {selected.kind === "image" ? <img src={selected.url} alt="" /> : <FileTile file={selected.file} />}
          <div className="stack">
            <small className="muted">
              {formatSize(selected.size)} · uploaded {new Date(selected.uploadedAt).toLocaleDateString()}
            </small>
            <label>Link address<input readOnly value={selected.url} onFocus={(e) => e.target.select()} /></label>
            {selected.kind === "file" && (
              <small className="muted">
                To link to it, use the file button on a text block's toolbar, choose "A file" for a button, or choose
                it for a menu link. {/\.pdf$/i.test(selected.file) ? "It opens in the browser." : "Visitors download it."}
              </small>
            )}
            <div><button className="textlink danger" onClick={() => remove(selected)}>Delete permanently</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MediaLibrary({ site }: { site: Site }) {
  return (
    <>
      <h1>Media library</h1>
      <MediaGrid site={site} />
    </>
  );
}

export function MediaPicker({ site, kind = "image", onPick, onClose }: {
  site: Site;
  kind?: MediaKind;
  onPick: (item: MediaItem) => void;
  onClose: () => void;
}) {
  const title = kind === "file" ? "Choose a file" : "Choose an image";
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="modalbody" onClick={(e) => e.stopPropagation()}>
        <div className="heading-row">
          <h2>{title}</h2>
          <button type="button" onClick={onClose}>Close</button>
        </div>
        <MediaGrid site={site} kind={kind} onPick={onPick} />
      </div>
    </div>
  );
}
