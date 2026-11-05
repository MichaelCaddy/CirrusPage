import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaItem, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";

const ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

interface GridProps {
  site: SiteWithBase;
  /** When set, clicking an image chooses it rather than selecting it for management. */
  onPick?: (item: MediaItem) => void;
}

function MediaGrid({ site, onPick }: GridProps) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [selected, setSelected] = useState<MediaItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api.listMedia(site.id).then(setItems), [site.id]);

  useEffect(() => {
    load().catch((e) => setError(errorMessage(e, "Could not load media")));
  }, [load]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) await api.uploadImage(site.id, file);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function remove(item: MediaItem) {
    if (!confirm(`Permanently delete this image? Pages using it will show a broken image.`)) return;
    try {
      await api.deleteMedia(site.id, item.file);
      setSelected(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Could not delete the image"));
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
          {busy ? "Uploading…" : "Upload images"}
        </button>
        <span className="muted">or drag files here. PNG, JPEG, WebP or GIF, up to 10 MB.</span>
        <input ref={fileInput} type="file" hidden multiple accept={ACCEPT} onChange={(e) => upload(e.target.files)} />
      </div>
      {error && <p role="alert" className="notice error">{error}</p>}
      {items === null && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p className="muted">No images yet.</p>}
      <div className="mediagrid">
        {items?.map((item) => (
          <button
            key={item.file}
            className={`thumb ${selected?.file === item.file ? "selected" : ""}`}
            onClick={() => (onPick ? onPick(item) : setSelected(item))}
          >
            <img src={item.url} alt={item.file} loading="lazy" />
          </button>
        ))}
      </div>
      {selected && !onPick && (
        <div className="panel mediadetail">
          <img src={selected.url} alt="" />
          <div className="stack">
            <small className="muted">
              {formatSize(selected.size)} · uploaded {new Date(selected.uploadedAt).toLocaleDateString()}
            </small>
            <label>File URL<input readOnly value={selected.url} onFocus={(e) => e.target.select()} /></label>
            <div><button className="textlink danger" onClick={() => remove(selected)}>Delete permanently</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MediaLibrary({ site }: { site: SiteWithBase }) {
  return (
    <>
      <h1>Media library</h1>
      <MediaGrid site={site} />
    </>
  );
}

export function MediaPicker({ site, onPick, onClose }: { site: SiteWithBase; onPick: (item: MediaItem) => void; onClose: () => void }) {
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Choose an image" onClick={onClose}>
      <div className="modalbody" onClick={(e) => e.stopPropagation()}>
        <div className="heading-row">
          <h2>Choose an image</h2>
          <button onClick={onClose}>Close</button>
        </div>
        <MediaGrid site={site} onPick={onPick} />
      </div>
    </div>
  );
}
