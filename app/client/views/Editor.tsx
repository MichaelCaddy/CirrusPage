import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveDesign } from "../../shared/design";
import { buildNav, onePageSections, renderPage } from "../../shared/render";
import { resolveStyle, styleVars } from "../../shared/style";
import type { Block, NavItem, Page, Revision, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";
import { BlockCanvas, BlockSettings, GrowingText } from "../blocks/BlockCanvas";
import { useUndoable } from "../blocks/useUndoable";
import { navigate, setUnsavedChanges } from "../router";

interface Draft {
  title: string;
  slug: string;
  status: Page["status"];
  blocks: Block[];
}

const toDraft = ({ title, slug, status, blocks }: Page): Draft => ({ title, slug, status, blocks });
const BLANK: Draft = { title: "", slug: "", status: "draft", blocks: [] };

/** Makes the editing canvas look like the published site: colours, fonts and width. */
const canvasStyle = (site: SiteWithBase) => {
  const d = resolveDesign(site.design);
  return {
    "--site-accent": site.accentColor,
    "--site-bg": d.colors.background,
    "--site-text": d.colors.text,
    ...styleVars(resolveStyle(site.style)),
  } as React.CSSProperties;
};

export function Editor({ site, pageId }: { site: SiteWithBase; pageId: string | null }) {
  const [page, setPage] = useState<Page | null>(null);
  const [allPages, setAllPages] = useState<Page[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    api.listPages(site.id).then(
      (pages) => {
        setAllPages(pages);
        if (pageId) {
          const found = pages.find((p) => p.id === pageId);
          if (found) setPage(found);
          else setLoadError("This page no longer exists.");
        }
      },
      (e) => setLoadError(errorMessage(e, "Could not load the page"))
    );
  }, [site.id, pageId]);

  if (loadError) {
    return (
      <div className="center stack">
        <p className="notice error">{loadError}</p>
        <a href="#/pages">Back to pages</a>
      </div>
    );
  }
  if (pageId && !page) return <div className="center muted">Loading…</div>;

  return <EditorForm site={site} page={page} allPages={allPages} />;
}

function EditorForm({ site, page: initial, allPages }: { site: SiteWithBase; page: Page | null; allPages: Page[] }) {
  const [page, setPage] = useState(initial);
  const [saved, setSaved] = useState<Draft>(initial ? toDraft(initial) : BLANK);
  const history = useUndoable<Draft>(saved);
  const draft = history.value;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"page" | "block">("page");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const isHome = saved.slug === "home";
  const isTrash = saved.status === "trash";
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const selectedBlock = draft.blocks.find((b) => b.id === selectedId) ?? null;

  useEffect(() => {
    setUnsavedChanges(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => () => setUnsavedChanges(false), []);

  const selectBlock = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) setTab("block");
  }, []);

  async function save(status: Page["status"]) {
    if (!draft.title.trim()) {
      setMessage({ text: "Please add a title before saving.", error: true });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const input = { ...draft, status };
      const result = page
        ? await api.updatePage(site.id, page.id, { ...input, baseUpdatedAt: page.updatedAt })
        : await api.createPage(site.id, input);
      setUnsavedChanges(false);
      if (!page) {
        // A new page now has an id: move to its permanent editor URL.
        location.replace(`#/pages/${result.id}`);
        return;
      }
      setPage(result);
      setSaved(toDraft(result));
      history.reset(toDraft(result));
      setMessage({ text: result.status === "published" ? "Published. Your changes are live." : "Draft saved." });
    } catch (err) {
      setMessage({ text: errorMessage(err, "Save failed"), error: true });
    } finally {
      setBusy(false);
    }
  }

  const saveRef = useRef(save);
  saveRef.current = save;
  const statusRef = useRef(saved.status);
  statusRef.current = saved.status;

  // Ctrl/Cmd+S saves without changing the page's published state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (statusRef.current !== "trash") saveRef.current(statusRef.current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function moveToTrash() {
    if (!page || !confirm(`Move "${page.title}" to the trash? It will be removed from the live site.`)) return;
    try {
      await api.bulkPages(site.id, [page.id], "trash");
      setUnsavedChanges(false);
      navigate("pages");
    } catch (err) {
      setMessage({ text: errorMessage(err, "Could not move the page to the trash"), error: true });
    }
  }

  async function restoreFromTrash() {
    if (!page) return;
    try {
      const pages = await api.bulkPages(site.id, [page.id], "restore");
      const restored = pages.find((p) => p.id === page.id)!;
      setPage(restored);
      setSaved(toDraft(restored));
      history.reset(toDraft(restored));
      setMessage({ text: "Restored as a draft." });
    } catch (err) {
      setMessage({ text: errorMessage(err, "Could not restore the page"), error: true });
    }
  }

  function revisionRestored(result: Page) {
    setPage(result);
    setSaved(toDraft(result));
    history.reset(toDraft(result));
    setSelectedId(null);
    setMessage({ text: result.status === "published" ? "Revision restored and published." : "Revision restored." });
  }

  const live = `${site.publicBase}${isHome ? "/" : `/${saved.slug}/`}`;

  return (
    <div className="editor">
      <header className="editorbar">
        <a className="button" href="#/pages" title="Back to pages">←</a>
        <button title="Undo" aria-label="Undo" disabled={!history.canUndo || isTrash} onClick={history.undo}>↶</button>
        <button title="Redo" aria-label="Redo" disabled={!history.canRedo || isTrash} onClick={history.redo}>↷</button>
        <span className="muted editorstatus" role="status">
          {message ? <span className={message.error ? "text-error" : ""}>{message.text}</span> : dirty ? "Unsaved changes" : ""}
        </span>
        <span className="spacer" />
        {saved.status === "published" && !dirty && <a href={live} target="_blank" rel="noreferrer">View page ↗</a>}
        <button disabled={isTrash} onClick={() => setShowPreview(true)}>Preview</button>
        {!isTrash && saved.status === "draft" && (
          <button disabled={busy || (!dirty && !!page)} onClick={() => save("draft")}>Save draft</button>
        )}
        {!isTrash && (
          <button className="primary" disabled={busy || (saved.status === "published" && !dirty)} onClick={() => save("published")}>
            {busy ? "Saving…" : saved.status === "published" ? "Update" : "Publish"}
          </button>
        )}
      </header>

      <div className="editorbody">
        <div className="canvasscroll" style={canvasStyle(site)} onClick={() => selectBlock(null)}>
          {isTrash && (
            <div className="notice trashnotice" onClick={(e) => e.stopPropagation()}>
              This page is in the trash and can't be edited.{" "}
              <button className="textlink" onClick={restoreFromTrash}>Restore it</button>
            </div>
          )}
          <fieldset className="canvas" disabled={isTrash}>
            {!isHome || draft.title ? (
              <GrowingText
                className="canvastitle"
                placeholder="Add title"
                aria-label="Page title"
                value={draft.title}
                maxLength={120}
                onClick={(e) => { e.stopPropagation(); selectBlock(null); setTab("page"); }}
                onChange={(e) => history.set({ ...draft, title: e.target.value.replace(/\n/g, " ") }, "title")}
              />
            ) : null}
            <BlockCanvas
              site={site}
              blocks={draft.blocks}
              selectedId={selectedId}
              onSelect={selectBlock}
              onChange={(blocks, key) => history.set({ ...draft, blocks }, key)}
            />
          </fieldset>
        </div>

        <aside className="inspector">
          <div className="inspectortabs">
            <button className={tab === "page" ? "active" : ""} onClick={() => setTab("page")}>Page</button>
            <button className={tab === "block" ? "active" : ""} onClick={() => setTab("block")}>Block</button>
          </div>
          {tab === "block" ? (
            selectedBlock && !isTrash ? (
              <BlockSettings
                key={selectedBlock.id}
                site={site}
                pages={allPages}
                block={selectedBlock}
                onChange={(next) =>
                  history.set({ ...draft, blocks: draft.blocks.map((b) => (b.id === next.id ? next : b)) }, `settings:${next.id}`)
                }
              />
            ) : (
              <p className="muted pad">Select a block to change its settings.</p>
            )
          ) : (
            <PageSettings
              site={site}
              page={page}
              draft={draft}
              saved={saved}
              isHome={isHome}
              busy={busy}
              onSlug={(slug) => history.set({ ...draft, slug }, "slug")}
              onUnpublish={() => save("draft")}
              onTrash={moveToTrash}
              onRevisionRestored={revisionRestored}
              dirty={dirty}
            />
          )}
        </aside>
      </div>

      {showPreview && (
        <PreviewModal site={site} draft={draft} isHome={isHome} allPages={allPages} pageId={page?.id} onClose={() => setShowPreview(false)} />
      )}
    </div>
  );
}

interface PageSettingsProps {
  site: SiteWithBase;
  page: Page | null;
  draft: Draft;
  saved: Draft;
  isHome: boolean;
  busy: boolean;
  dirty: boolean;
  onSlug: (slug: string) => void;
  onUnpublish: () => void;
  onTrash: () => void;
  onRevisionRestored: (page: Page) => void;
}

function PageSettings({ site, page, draft, saved, isHome, busy, dirty, onSlug, onUnpublish, onTrash, onRevisionRestored }: PageSettingsProps) {
  const statusLabel = saved.status === "published" ? "Published" : saved.status === "trash" ? "In trash" : "Draft";
  return (
    <div className="stack pad">
      <div className="kv"><span>Status</span><strong>{statusLabel}</strong></div>
      {page && <div className="kv"><span>Last saved</span><span>{new Date(page.updatedAt).toLocaleString()}</span></div>}
      {!isHome && saved.status !== "trash" && (
        <label>
          Page address
          <input
            value={draft.slug}
            placeholder="Created from the title"
            maxLength={60}
            onChange={(e) => onSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
          />
          <small className="muted">/{draft.slug || "…"}/</small>
        </label>
      )}
      {isHome && <small className="muted">This is your front page. It's always published and can't be moved or deleted.</small>}
      {!isHome && page && saved.status === "published" && (
        <button disabled={busy} onClick={onUnpublish}>Switch to draft</button>
      )}
      {!isHome && page && saved.status !== "trash" && (
        <button className="textlink danger" onClick={onTrash}>Move to trash</button>
      )}
      {page && saved.status !== "trash" && (
        <Revisions site={site} page={page} dirty={dirty} onRestored={onRevisionRestored} />
      )}
    </div>
  );
}

function Revisions({ site, page, dirty, onRestored }: { site: SiteWithBase; page: Page; dirty: boolean; onRestored: (p: Page) => void }) {
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api.listRevisions(site.id, page.id).then(setRevisions, (e) => setError(errorMessage(e, "Could not load revisions")));
  }, [site.id, page.id]);

  async function restore(r: Revision) {
    const warning = dirty ? " Your unsaved changes will be lost." : "";
    if (!confirm(`Restore the version from ${new Date(r.savedAt).toLocaleString()}?${warning}`)) return;
    try {
      onRestored(await api.restoreRevision(site.id, page.id, r.id));
      setRevisions(null);
    } catch (err) {
      setError(errorMessage(err, "Could not restore that revision"));
    }
  }

  return (
    <details className="revisions" onToggle={(e) => { if (e.currentTarget.open) load(); }}>
      <summary>Revisions</summary>
      {error && <p className="text-error">{error}</p>}
      {revisions?.length === 0 && <p className="muted">Earlier versions appear here after you save changes.</p>}
      <ul className="plain">
        {revisions?.map((r) => (
          <li key={r.id}>
            <span title={r.title}>{new Date(r.savedAt).toLocaleString()}</span>
            <button className="textlink right" onClick={() => restore(r)}>Restore</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const DEVICES = [
  { id: "desktop", label: "Desktop", width: "100%" },
  { id: "tablet", label: "Tablet", width: "768px" },
  { id: "phone", label: "Phone", width: "390px" },
];

function PreviewModal({ site, draft, isHome, allPages, pageId, onClose }: {
  site: SiteWithBase;
  draft: Draft;
  isHome: boolean;
  allPages: Page[];
  pageId?: string;
  onClose: () => void;
}) {
  const [device, setDevice] = useState(DEVICES[0]);

  // Rendered by the same code that writes the static files, so this matches what gets published.
  const html = useMemo(() => {
    const others = allPages.filter((p) => p.id !== pageId);
    const self = { ...draft, id: pageId ?? "new", siteId: site.id, updatedAt: "", slug: draft.slug || "preview", status: "published" as const };
    const pages = [...others, isHome ? { ...self, slug: "home" } : self];
    const nav: NavItem[] = buildNav(pages, site.menu);
    // A one-page site's home page shows every other page as a section, so preview that too.
    const sections = isHome && resolveDesign(site.design).layout === "onepage" ? onePageSections(pages, nav) : undefined;
    return renderPage(site, isHome ? { ...self, slug: "home" } : self, nav, { base: site.publicBase, preview: true, sections });
  }, [site, draft, isHome, allPages, pageId]);

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Page preview">
      <div className="previewbar">
        <strong>Preview</strong>
        <span className="segmented">
          {DEVICES.map((d) => (
            <button key={d.id} className={device.id === d.id ? "active" : ""} onClick={() => setDevice(d)}>{d.label}</button>
          ))}
        </span>
        <span className="spacer" />
        <button onClick={onClose}>Close preview</button>
      </div>
      <div className="previewstage">
        {/* sandbox="" gives the preview no script access or same-origin rights. */}
        <iframe title="Page preview" sandbox="" srcDoc={html} style={{ width: device.width }} />
      </div>
    </div>
  );
}
