import { FormEvent, useState } from "react";
import { findTemplate } from "../../shared/templates";
import type { SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";
import { TemplateGrid } from "./Design";

interface Props {
  sites: SiteWithBase[];
  onCreated: (site: SiteWithBase) => void;
  onOpen: (id: string) => void;
}

export function Sites({ sites, onCreated, onOpen }: Props) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<string | null>(null); // "" = blank
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.createSite(name, template || undefined));
    } catch (err) {
      setError(errorMessage(err, "Could not create the website"));
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Your websites</h1>
      {sites.length > 0 ? (
        <table className="table">
          <thead><tr><th>Name</th><th>Tagline</th><th>Created</th><th /></tr></thead>
          <tbody>
            {sites.map((s) => (
              <tr key={s.id}>
                <td><button className="textlink strong" onClick={() => onOpen(s.id)}>{s.name}</button></td>
                <td>{s.tagline || <span className="muted">—</span>}</td>
                <td>{new Date(s.createdAt).toLocaleDateString()}</td>
                <td className="right"><a href={`${s.publicBase}/`} target="_blank" rel="noreferrer">Visit ↗</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">You don't have a website yet. Create your first one below.</p>
      )}
      <form className="panel stack" onSubmit={create}>
        <h2>Add a new website</h2>
        <label className="narrow">
          1. Your business name
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="e.g. Sunny Side Café" />
        </label>
        <div className="stack">
          <strong>2. Choose a starting design</strong>
          <small className="muted">
            Each one comes with example pages written for that kind of business — just replace the words and add your
            photos. You can change the look at any time on the Design page.
          </small>
          <TemplateGrid siteName={name} selected={template ?? undefined} actionLabel="Use this design" onPick={(t) => setTemplate(t.id)} />
          <label className="checkline">
            <input type="radio" name="blank" checked={template === ""} onChange={() => setTemplate("")} />
            Or start with a blank site (just a home page)
          </label>
        </div>
        {error && <p role="alert" className="notice error">{error}</p>}
        <div className="row">
          <button className="primary" disabled={busy || template === null}>{busy ? "Creating…" : "Create website"}</button>
          {template === null
            ? <span className="muted">Choose a design to continue.</span>
            : <span className="muted">Starting from: {template ? findTemplate(template)!.name : "Blank site"}</span>}
        </div>
      </form>
    </>
  );
}
