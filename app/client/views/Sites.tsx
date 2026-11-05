import { FormEvent, useState } from "react";
import type { SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";

interface Props {
  sites: SiteWithBase[];
  onCreated: (site: SiteWithBase) => void;
  onOpen: (id: string) => void;
}

export function Sites({ sites, onCreated, onOpen }: Props) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await api.createSite(name));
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
      <form className="panel stack narrow" onSubmit={create}>
        <h2>Add a new website</h2>
        <label>Website name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></label>
        {error && <p role="alert" className="notice error">{error}</p>}
        <div><button className="primary" disabled={busy}>{busy ? "Creating…" : "Create website"}</button></div>
      </form>
    </>
  );
}
