import { useEffect, useState } from "react";
import { LOGO_DATA_URI } from "../shared/logo";
import type { Site, UserRole } from "../shared/types";
import { api, errorMessage, session } from "./api";
import { navigate, useRoute } from "./router";
import { Dashboard } from "./views/Dashboard";
import { Editor } from "./views/Editor";
import { Login } from "./views/Login";
import { MediaLibrary } from "./views/MediaLibrary";
import { PagesList } from "./views/PagesList";
import { Settings } from "./views/Settings";
import { Design } from "./views/Design";
import { Domain } from "./views/Domain";
import { Setup } from "./views/Setup";
import { Users } from "./views/Users";

const MENU = [
  { path: "", label: "Dashboard", icon: "▦" },
  { path: "pages", label: "Pages", icon: "▤" },
  { path: "media", label: "Media", icon: "▧" },
  { path: "design", label: "Design", icon: "✎" },
  { path: "settings", label: "Settings", icon: "⚙" },
  { path: "domain", label: "Domain", icon: "◎", adminOnly: true },
  { path: "users", label: "Users", icon: "☺", adminOnly: true },
];

export function App() {
  const [signedIn, setSignedIn] = useState(() => Boolean(session.token));
  if (!signedIn) return <Login onSuccess={() => setSignedIn(true)} />;
  return <Admin onSignOut={() => { session.clear(); location.hash = ""; setSignedIn(false); }} />;
}

function Admin({ onSignOut }: { onSignOut: () => void }) {
  const route = useRoute();
  // undefined while loading, null when nobody has set the website up yet.
  const [site, setSite] = useState<Site | null | undefined>(undefined);
  const [role, setRole] = useState<UserRole | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getSite(), api.me()]).then(
      ([s, me]) => { setSite(s); setRole(me.role); },
      (e) => setError(errorMessage(e, "Could not load the website"))
    );
  }, []);

  if (error) return <div className="center"><p className="notice error">{error}</p></div>;
  if (site === undefined) return <div className="center muted">Loading…</div>;

  const isAdmin = role === "admin";
  const section = route[0] ?? "";

  // The block editor takes over the whole window, leaving more room for writing.
  if (site && section === "pages" && route[1]) {
    return <Editor key={route[1]} site={site} pageId={route[1] === "new" ? null : route[1]} />;
  }

  let view;
  if (!site) {
    view = <Setup onCreated={(created) => { setSite(created); navigate(""); }} />;
  } else if (section === "pages") {
    view = <PagesList site={site} />;
  } else if (section === "media") {
    view = <MediaLibrary site={site} />;
  } else if (section === "design") {
    view = <Design site={site} onSaved={setSite} />;
  } else if (section === "domain" && isAdmin) {
    view = <Domain />;
  } else if (section === "users" && isAdmin) {
    view = <Users me={session.email} />;
  } else if (section === "settings") {
    view = <Settings site={site} onSaved={setSite} />;
  } else {
    view = <Dashboard site={site} />;
  }

  return (
    <div className="admin">
      <header className="adminbar">
        <strong className="logo"><img src={LOGO_DATA_URI} alt="" /> CirrusPage</strong>
        {site && <span>{site.name}</span>}
        {site && <a href={"/"} target="_blank" rel="noreferrer">Visit site ↗</a>}
        <span className="spacer" />
        <span className="muted-light">{session.email}</span>
        <button className="barlink" onClick={onSignOut}>Sign out</button>
      </header>
      {/* Empty during setup, when there is nothing to manage yet. */}
      <nav className="sidemenu">
        {site && MENU.filter((m) => isAdmin || !m.adminOnly).map((m) => (
          <a key={m.path} href={`#/${m.path}`} className={section === m.path ? "active" : ""}>
            <span aria-hidden="true">{m.icon}</span> {m.label}
          </a>
        ))}
      </nav>
      <main className="content">{view}</main>
    </div>
  );
}
