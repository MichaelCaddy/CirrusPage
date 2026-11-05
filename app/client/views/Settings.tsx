import { FormEvent, useState } from "react";
import type { SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";

export function Settings({ site, onSaved }: { site: SiteWithBase; onSaved: (s: SiteWithBase) => void }) {
  const [form, setForm] = useState({
    name: site.name,
    tagline: site.tagline,
    accentColor: site.accentColor,
    footerText: site.footerText,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      onSaved(await api.updateSite(site.id, form));
      setMessage({ text: "Settings saved. All pages have been republished." });
    } catch (err) {
      setMessage({ text: errorMessage(err, "Save failed"), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Settings</h1>
      <form className="panel stack narrow" onSubmit={save}>
        <label>Site title<input {...field("name")} maxLength={80} required /></label>
        <label>Tagline<input {...field("tagline")} maxLength={160} /><small className="muted">A few words shown beneath the site title.</small></label>
        <label>Accent colour<input type="color" {...field("accentColor")} /></label>
        <label>Footer text<input {...field("footerText")} maxLength={200} /></label>
        {message && <p role="status" className={`notice ${message.error ? "error" : "success"}`}>{message.text}</p>}
        <div><button className="primary" disabled={busy}>{busy ? "Publishing…" : "Save changes"}</button></div>
      </form>
    </>
  );
}
