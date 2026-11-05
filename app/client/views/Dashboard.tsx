import { FormEvent, useEffect, useState } from "react";
import type { Page, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";
import { navigate } from "../router";

export function Dashboard({ site }: { site: SiteWithBase }) {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listPages(site.id).then(setPages, (e) => setError(errorMessage(e, "Could not load pages")));
  }, [site.id]);

  async function quickDraft(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const page = await api.createPage(site.id, {
        title,
        blocks: text.trim() ? [{ id: crypto.randomUUID(), type: "paragraph", text }] : [],
      });
      setPages((p) => [...(p ?? []), page]);
      setTitle("");
      setText("");
    } catch (err) {
      setError(errorMessage(err, "Could not save the draft"));
    } finally {
      setBusy(false);
    }
  }

  const count = (status: Page["status"]) => (pages ?? []).filter((p) => p.status === status).length;
  const recent = [...(pages ?? [])]
    .filter((p) => p.status !== "trash")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);

  return (
    <>
      <div className="heading-row">
        <h1>Dashboard</h1>
        <a className="button primary" href="#/pages/new">Add new page</a>
      </div>
      {error && <p role="alert" className="notice error">{error}</p>}
      <div className="grid">
        <section className="panel">
          <h2>At a glance</h2>
          <div className="stats">
            <a href="#/pages"><b>{count("published")}</b> published</a>
            <a href="#/pages"><b>{count("draft")}</b> {count("draft") === 1 ? "draft" : "drafts"}</a>
            <a href="#/pages"><b>{count("trash")}</b> in trash</a>
          </div>
          <h2>Recently edited</h2>
          {pages === null ? (
            <p className="muted">Loading…</p>
          ) : (
            <ul className="plain">
              {recent.map((p) => (
                <li key={p.id}>
                  <button className="textlink" onClick={() => navigate(`pages/${p.id}`)}>{p.title}</button>
                  {p.status === "draft" && <span className="badge">Draft</span>}
                  <span className="muted right">{new Date(p.updatedAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <form className="panel stack" onSubmit={quickDraft}>
          <h2>Quick draft</h2>
          <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required /></label>
          <label>Content<textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="What's on your mind?" /></label>
          <div><button disabled={busy}>{busy ? "Saving…" : "Save draft"}</button></div>
        </form>
      </div>
    </>
  );
}
