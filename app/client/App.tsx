import { useCallback, useEffect, useState } from "react";
import type { SiteWithBase } from "../shared/types";
import { api, errorMessage, session } from "./api";
import { navigate, useRoute } from "./router";
import { Dashboard } from "./views/Dashboard";
import { Editor } from "./views/Editor";
import { Login } from "./views/Login";
import { MediaLibrary } from "./views/MediaLibrary";
import { PagesList } from "./views/PagesList";
import { Settings } from "./views/Settings";
import { Design } from "./views/Design";
import { Sites } from "./views/Sites";

const SITE_KEY = "lambdahost_site";

const remembered = () => {
  try {
    return localStorage.getItem(SITE_KEY);
  } catch {
    return null;
  }
};

const remember = (id: string) => {
  try {
    localStorage.setItem(SITE_KEY, id);
  } catch {
    // Only a convenience: the first site is used next time instead.
  }
};

const MENU = [
  { path: "", label: "Dashboard", icon: "▦" },
  { path: "pages", label: "Pages", icon: "▤" },
  { path: "media", label: "Media", icon: "▧" },
  { path: "design", label: "Design", icon: "✎" },
  { path: "settings", label: "Settings", icon: "⚙" },
  { path: "sites", label: "All websites", icon: "◫" },
];

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(session.token));
  if (!signedIn) return <Login onSuccess={() => setSignedIn(true)} />;
  return <Admin onSignOut={() => { session.clear(); location.hash = ""; setSignedIn(false); }} />;
}

function Admin({ onSignOut }: { onSignOut: () => void }) {
  const route = useRoute();
  const [sites, setSites] = useState<SiteWithBase[] | null>(null);
  const [siteId, setSiteId] = useState<string | null>(remembered);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listSites().then(setSites, (e) => setError(errorMessage(e, "Could not load your websites")));
  }, []);

  const selectSite = useCallback((id: string) => {
    remember(id);
    setSiteId(id);
  }, []);

  const addSite = useCallback((site: SiteWithBase) => {
    setSites((s) => [...(s ?? []), site]);
    selectSite(site.id);
    navigate("");
  }, [selectSite]);

  const updateSite = useCallback((site: SiteWithBase) => {
    setSites((s) => (s ?? []).map((x) => (x.id === site.id ? site : x)));
  }, []);

  if (error) return <div className="center"><p className="notice error">{error}</p></div>;
  if (!sites) return <div className="center muted">Loading…</div>;

  const site = sites.find((s) => s.id === siteId) ?? sites[0];
  const section = route[0] ?? "";

  // The block editor takes over the whole window, leaving more room for writing.
  if (site && section === "pages" && route[1]) {
    return <Editor key={`${site.id}/${route[1]}`} site={site} pageId={route[1] === "new" ? null : route[1]} />;
  }

  let view;
  if (!site || section === "sites") {
    view = <Sites sites={sites} onCreated={addSite} onOpen={(id) => { selectSite(id); navigate(""); }} />;
  } else if (section === "pages") {
    view = <PagesList key={site.id} site={site} />;
  } else if (section === "media") {
    view = <MediaLibrary key={site.id} site={site} />;
  } else if (section === "design") {
    view = <Design key={site.id} site={site} onSaved={updateSite} />;
  } else if (section === "settings") {
    view = <Settings key={site.id} site={site} onSaved={updateSite} />;
  } else {
    view = <Dashboard key={site.id} site={site} />;
  }

  return (
    <div className="admin">
      <header className="adminbar">
        <strong className="logo">λ LambdaHost</strong>
        {site && sites.length > 1 && (
          <select aria-label="Current website" value={site.id} onChange={(e) => selectSite(e.target.value)}>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {site && sites.length === 1 && <span>{site.name}</span>}
        {site && <a href={`${site.publicBase}/`} target="_blank" rel="noreferrer">Visit site ↗</a>}
        <span className="spacer" />
        <span className="muted-light">{session.email}</span>
        <button className="barlink" onClick={onSignOut}>Sign out</button>
      </header>
      <nav className="sidemenu">
        {MENU.map((m) => (
          <a key={m.path} href={`#/${m.path}`} className={section === m.path ? "active" : ""}>
            <span aria-hidden="true">{m.icon}</span> {m.label}
          </a>
        ))}
      </nav>
      <main className="content">{view}</main>
    </div>
  );
}
