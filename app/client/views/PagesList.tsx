import { useEffect, useMemo, useState } from "react";
import type { BulkAction, Page, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";

type Tab = "all" | Page["status"];

const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "published", label: "Published" },
  { id: "draft", label: "Drafts" },
  { id: "trash", label: "Trash" },
];

const STATUS_LABEL: Record<Page["status"], string> = { published: "Published", draft: "Draft", trash: "In trash" };

export function PagesList({ site }: { site: SiteWithBase }) {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkAction, setBulkAction] = useState<BulkAction | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listPages(site.id).then(setPages, (e) => setError(errorMessage(e, "Could not load pages")));
  }, [site.id]);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, published: 0, draft: 0, trash: 0 };
    for (const p of pages ?? []) {
      c[p.status]++;
      if (p.status !== "trash") c.all++;
    }
    return c;
  }, [pages]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (pages ?? [])
      .filter((p) => (tab === "all" ? p.status !== "trash" : p.status === tab))
      .filter((p) => !q || p.title.toLowerCase().includes(q) || p.slug.includes(q))
      .sort((a, b) => (a.slug === "home" ? -1 : b.slug === "home" ? 1 : b.updatedAt.localeCompare(a.updatedAt)));
  }, [pages, tab, search]);

  const selectable = visible.filter((p) => p.slug !== "home");
  const allSelected = selectable.length > 0 && selectable.every((p) => selected.has(p.id));

  const changeTab = (next: Tab) => {
    setTab(next);
    setSelected(new Set());
    setBulkAction("");
  };

  async function run(task: () => Promise<void>, failure: string) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(errorMessage(err, failure));
    } finally {
      setBusy(false);
    }
  }

  const applyBulk = (ids: string[], action: BulkAction) =>
    run(async () => {
      if (action === "delete" && !confirm(`Permanently delete ${ids.length === 1 ? "this page" : `${ids.length} pages`}? This can't be undone.`)) return;
      setPages(await api.bulkPages(site.id, ids, action));
      setSelected(new Set());
      setBulkAction("");
    }, "That action failed");

  const duplicate = (page: Page) =>
    run(async () => {
      const copy = await api.duplicatePage(site.id, page.id);
      setPages((ps) => [...(ps ?? []), copy]);
    }, "Could not duplicate the page");

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <div className="heading-row">
        <h1>Pages</h1>
        <a className="button primary" href="#/pages/new">Add new page</a>
      </div>
      {error && <p role="alert" className="notice error">{error}</p>}

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => changeTab(t.id)}>
            {t.label} <span className="muted">({counts[t.id]})</span>
          </button>
        ))}
        <span className="spacer" />
        <input type="search" aria-label="Search pages" placeholder="Search pages…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="bulkbar">
        <select aria-label="Bulk action" value={bulkAction} onChange={(e) => setBulkAction(e.target.value as BulkAction | "")}>
          <option value="">Bulk actions</option>
          {tab === "trash" ? (
            <>
              <option value="restore">Restore</option>
              <option value="delete">Delete permanently</option>
            </>
          ) : (
            <>
              <option value="publish">Publish</option>
              <option value="draft">Switch to draft</option>
              <option value="trash">Move to trash</option>
            </>
          )}
        </select>
        <button disabled={busy || !bulkAction || selected.size === 0} onClick={() => bulkAction && applyBulk([...selected], bulkAction)}>Apply</button>
        <span className="muted">{selected.size > 0 && `${selected.size} selected`}</span>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th className="check">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((p) => p.id)))}
              />
            </th>
            <th>Title</th>
            <th>Address</th>
            <th>Status</th>
            <th>Last edited</th>
          </tr>
        </thead>
        <tbody>
          {pages === null && <tr><td colSpan={5} className="muted">Loading…</td></tr>}
          {pages !== null && visible.length === 0 && <tr><td colSpan={5} className="muted">No pages found.</td></tr>}
          {visible.map((p) => {
            const home = p.slug === "home";
            const address = home ? "/" : `/${p.slug}/`;
            return (
              <tr key={p.id}>
                <td className="check">
                  <input
                    type="checkbox"
                    aria-label={`Select ${p.title}`}
                    disabled={home}
                    checked={selected.has(p.id)}
                    onChange={() => toggle(p.id)}
                  />
                </td>
                <td>
                  {p.status === "trash" ? (
                    <strong>{p.title}</strong>
                  ) : (
                    <a className="strong" href={`#/pages/${p.id}`}>{p.title}</a>
                  )}
                  {home && <span className="badge">Front page</span>}
                  <div className="rowactions">
                    {p.status === "trash" ? (
                      <>
                        <button className="textlink" disabled={busy} onClick={() => applyBulk([p.id], "restore")}>Restore</button>
                        <button className="textlink danger" disabled={busy} onClick={() => applyBulk([p.id], "delete")}>Delete permanently</button>
                      </>
                    ) : (
                      <>
                        <a href={`#/pages/${p.id}`}>Edit</a>
                        <button className="textlink" disabled={busy} onClick={() => duplicate(p)}>Duplicate</button>
                        {p.status === "published" && (
                          <a href={`${site.publicBase}${address}`} target="_blank" rel="noreferrer">View</a>
                        )}
                        {!home && (
                          <button className="textlink danger" disabled={busy} onClick={() => applyBulk([p.id], "trash")}>Trash</button>
                        )}
                      </>
                    )}
                  </div>
                </td>
                <td className="muted">{address}</td>
                <td>{STATUS_LABEL[p.status]}</td>
                <td className="muted">{new Date(p.updatedAt).toLocaleString()}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
