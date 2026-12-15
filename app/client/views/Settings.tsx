import { FormEvent, useEffect, useRef, useState } from "react";
import { MAX_MENU_ITEMS, type MenuItem, type MenuLink, type Page, type Site } from "../../shared/types";
import { autoNav } from "../../shared/render";
import { MAX_SOCIAL_LINKS, SOCIAL_NETWORKS, socialIcon, type SocialLink, type SocialNetwork } from "../../shared/social";
import { api, errorMessage } from "../api";
import { FormatButtons, GrowingText } from "../blocks/BlockCanvas";
import { MediaPicker } from "./MediaLibrary";

export function Settings({ site, onSaved }: { site: Site; onSaved: (s: Site) => void }) {
  const [form, setForm] = useState({
    name: site.name,
    tagline: site.tagline,
    footerText: site.footerText,
  });
  // null means "list every published page automatically".
  const [menu, setMenu] = useState<MenuItem[] | null>(site.menu ?? null);
  const [social, setSocial] = useState<SocialLink[]>(site.social ?? []);
  const [pages, setPages] = useState<Page[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const footerRef = useRef<HTMLTextAreaElement | null>(null);
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
  });

  useEffect(() => {
    api.listPages().then(
      (all) => setPages(all.filter((p) => p.status !== "trash")),
      (err) => setMessage({ text: errorMessage(err, "Could not load your pages"), error: true })
    );
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const saved = await api.updateSite({ ...form, menu, social });
      setSocial(saved.social ?? []); // shows email addresses as the server stored them
      onSaved(saved);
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
      <form className="stack narrow" onSubmit={save}>
        <fieldset className="panel stack">
          <legend>Site details</legend>
          <label>Site title<input {...field("name")} maxLength={80} required /></label>
          <label>Tagline<input {...field("tagline")} maxLength={160} /><small className="muted">A few words shown beneath the site title.</small></label>
          <div className="footertext">
            <label htmlFor="footer-text">Footer</label>
            <div className="formatbar" role="toolbar" aria-label="Footer formatting">
              <FormatButtons site={site} textRef={footerRef} onText={(footerText) => setForm({ ...form, footerText })} />
            </div>
            <GrowingText id="footer-text" inputRef={footerRef} {...field("footerText")} maxLength={1000} />
            <small className="muted">
              Shown at the bottom of every page. Press Enter for a new line, or leave a blank line between paragraphs.
              Select text and use the buttons for bold, italic, links (including email and phone) and files.
            </small>
          </div>
          <small className="muted">Colours, fonts and layout are on the <a href="#/design">Design</a> page.</small>
        </fieldset>
        <MenuEditor site={site} menu={menu} pages={pages} onChange={setMenu} />
        <SocialEditor links={social} onChange={setSocial} />
        {message && <p role="status" className={`notice ${message.error ? "error" : "success"}`}>{message.text}</p>}
        <div><button className="primary" disabled={busy}>{busy ? "Publishing…" : "Save changes"}</button></div>
      </form>
    </>
  );
}

const newId = () => crypto.randomUUID();

/** Email links are stored as mailto:, but editors type and see a plain address. */
const shownUrl = (link: SocialLink) => (link.network === "email" ? link.url.replace(/^mailto:/i, "") : link.url);

function SocialEditor({ links, onChange }: { links: SocialLink[]; onChange: (links: SocialLink[]) => void }) {
  const setLink = (i: number, changes: Partial<SocialLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...changes } : l)));
  const swap = (i: number, j: number) => {
    const next = [...links];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  // Suggests the first network not used yet.
  const unused = (Object.keys(SOCIAL_NETWORKS) as SocialNetwork[]).find((n) => !links.some((l) => l.network === n)) ?? "website";

  return (
    <fieldset className="panel stack">
      <legend>Social media links</legend>
      <p className="muted">These show as icons in the top right corner of every page, in this order.</p>
      {links.length > 0 && (
        <ol className="menulist">
          {links.map((link, i) => {
            const network = SOCIAL_NETWORKS[link.network];
            return (
              <li key={i}>
                <div className="menuitem" role="group" aria-label={`Social link ${i + 1}`}>
                  <span className="socialpreview" dangerouslySetInnerHTML={{ __html: socialIcon(link.network) }} />
                  <div className="menufields">
                    <label>Network
                      <select value={link.network} onChange={(e) => setLink(i, { network: e.target.value as SocialNetwork })}>
                        {Object.entries(SOCIAL_NETWORKS).map(([id, n]) => <option key={id} value={id}>{n.label}</option>)}
                      </select>
                    </label>
                    <label>{link.network === "email" ? "Email address" : "Web address"}
                      <input
                        type={link.network === "email" ? "email" : "url"}
                        value={shownUrl(link)}
                        onChange={(e) => setLink(i, { url: e.target.value })}
                        placeholder={network.placeholder}
                        maxLength={500}
                        required
                      />
                    </label>
                  </div>
                  <div className="menuactions">
                    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</button>
                    <button type="button" aria-label="Move down" disabled={i === links.length - 1} onClick={() => swap(i, i + 1)}>↓</button>
                    <button type="button" className="danger" aria-label="Remove link" onClick={() => onChange(links.filter((_, j) => j !== i))}>✕</button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <div>
        <button type="button" disabled={links.length >= MAX_SOCIAL_LINKS} onClick={() => onChange([...links, { network: unused, url: "" }])}>
          Add social link
        </button>
      </div>
    </fieldset>
  );
}

function MenuEditor({ site, menu, pages, onChange }: {
  site: Site;
  menu: MenuItem[] | null;
  pages: Page[];
  onChange: (menu: MenuItem[] | null) => void;
}) {
  // Switching to custom starts from what visitors see now, so nothing disappears unexpectedly.
  function useCustom() {
    const bySlug = new Map(pages.map((p) => [p.slug, p]));
    onChange(autoNav(pages).map((n) => ({ id: newId(), label: "", pageId: bySlug.get(n.slug!)!.id })));
  }

  if (menu === null) {
    return (
      <fieldset className="panel stack">
        <legend>Header menu</legend>
        <p className="muted">The menu at the top of every page lists all published pages: Home first, then A–Z.</p>
        <div><button type="button" onClick={useCustom} disabled={!pages.length}>Customise menu</button></div>
      </fieldset>
    );
  }

  const newLink = (): MenuLink => ({ id: newId(), label: "", pageId: pages[0].id });
  const swap = <T,>(list: T[], i: number, j: number) => {
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  };
  const setItem = (i: number, item: MenuItem) => onChange(menu.map((m, j) => (j === i ? item : m)));
  const setChildren = (i: number, children: MenuLink[]) =>
    setItem(i, { ...menu[i], children: children.length ? children : undefined });

  // Makes a top-level link (with no sub items of its own) a sub item of the link above it.
  const indent = (i: number) => {
    const { children: _none, ...link } = menu[i];
    const parent = menu[i - 1];
    onChange(menu.flatMap((m, j) =>
      j === i ? [] : j === i - 1 ? [{ ...parent, children: [...(parent.children ?? []), link] }] : [m]
    ));
  };
  // Moves a sub item back to the top level, straight after its parent.
  const outdent = (i: number, c: number) => {
    const parent = menu[i];
    const children = parent.children!.filter((_, k) => k !== c);
    onChange(menu.flatMap((m, j) =>
      j === i ? [{ ...parent, children: children.length ? children : undefined }, parent.children![c]] : [m]
    ));
  };

  return (
    <fieldset className="panel stack">
      <legend>Header menu</legend>
      <p className="muted">
        These links appear at the top of every page, in this order. Sub items show when visitors hover over their
        parent link. Links to draft pages stay hidden until the page is published.
      </p>
      {menu.length === 0 && <p className="muted">The menu is empty, so only the site title will show.</p>}
      <ol className="menulist">
        {menu.map((item, i) => {
          const children = item.children ?? [];
          return (
            <li key={item.id}>
              <MenuRow
                site={site}
                item={item}
                pages={pages}
                name={`Menu item ${i + 1}`}
                onChange={(next) => setItem(i, { ...next, children: item.children })}
              >
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => onChange(swap(menu, i, i - 1))}>↑</button>
                <button type="button" aria-label="Move down" disabled={i === menu.length - 1} onClick={() => onChange(swap(menu, i, i + 1))}>↓</button>
                <button
                  type="button"
                  aria-label="Make sub item"
                  title={i === 0 ? "Move another link above this one first" : children.length ? "Remove its sub items first" : "Make this a sub item of the link above"}
                  disabled={i === 0 || children.length > 0 || (menu[i - 1].children?.length ?? 0) >= MAX_MENU_ITEMS}
                  onClick={() => indent(i)}
                >→</button>
                <button type="button" className="danger" aria-label="Remove link" title={children.length ? "Also removes its sub items" : "Remove"} onClick={() => onChange(menu.filter((_, j) => j !== i))}>✕</button>
              </MenuRow>
              {children.length > 0 && (
                <ol className="menulist submenulist" aria-label={`Sub items of menu item ${i + 1}`}>
                  {children.map((child, c) => (
                    <li key={child.id}>
                      <MenuRow
                        site={site}
                        item={child}
                        pages={pages}
                        name={`Menu item ${i + 1} sub item ${c + 1}`}
                        onChange={(next) => setChildren(i, children.map((x, k) => (k === c ? next : x)))}
                      >
                        <button type="button" aria-label="Move up" disabled={c === 0} onClick={() => setChildren(i, swap(children, c, c - 1))}>↑</button>
                        <button type="button" aria-label="Move down" disabled={c === children.length - 1} onClick={() => setChildren(i, swap(children, c, c + 1))}>↓</button>
                        <button type="button" aria-label="Move to top level" title="Move to the top level of the menu" disabled={menu.length >= MAX_MENU_ITEMS} onClick={() => outdent(i, c)}>←</button>
                        <button type="button" className="danger" aria-label="Remove link" onClick={() => setChildren(i, children.filter((_, k) => k !== c))}>✕</button>
                      </MenuRow>
                    </li>
                  ))}
                </ol>
              )}
              <button
                type="button"
                className="textlink addsub"
                disabled={children.length >= MAX_MENU_ITEMS || !pages.length}
                onClick={() => setChildren(i, [...children, newLink()])}
              >
                + Add sub item
              </button>
            </li>
          );
        })}
      </ol>
      <div className="row">
        <button type="button" disabled={menu.length >= MAX_MENU_ITEMS || !pages.length} onClick={() => onChange([...menu, newLink()])}>
          Add link
        </button>
        <button type="button" className="textlink" onClick={() => onChange(null)}>Go back to the automatic menu</button>
      </div>
    </fieldset>
  );
}

/** The fields for one link. Sub items use it too, but are never given sub item controls. */
function MenuRow({ site, item, pages, name, onChange, children }: {
  site: Site;
  item: MenuLink;
  pages: Page[];
  name: string;
  onChange: (item: MenuLink) => void;
  children: React.ReactNode;
}) {
  const page = item.pageId ? pages.find((p) => p.id === item.pageId) : undefined;
  const update = (changes: Partial<MenuLink>) => onChange({ ...item, ...changes });
  const [picking, setPicking] = useState(false);
  return (
    <div className="menuitem" role="group" aria-label={name}>
      <div className="menufields">
        <label>Links to
          <select
            value={item.pageId ?? ""}
            onChange={(e) => update(e.target.value ? { pageId: e.target.value, url: undefined } : { pageId: undefined, url: "" })}
          >
            {pages.map((p) => <option key={p.id} value={p.id}>{p.title}{p.status === "draft" ? " (draft)" : ""}</option>)}
            {item.pageId && !page && <option value={item.pageId}>(deleted page)</option>}
            <option value="">Custom link…</option>
          </select>
        </label>
        {!item.pageId && (
          <label>Web address
            <input value={item.url ?? ""} onChange={(e) => update({ url: e.target.value })} placeholder="https://" maxLength={500} required />
          </label>
        )}
        {!item.pageId && (
          <button type="button" className="textlink" onClick={() => setPicking(true)}>Choose a file…</button>
        )}
        {picking && (
          <MediaPicker
            site={site}
            kind="file"
            onClose={() => setPicking(false)}
            onPick={(doc) => { update({ url: doc.url }); setPicking(false); }}
          />
        )}
        <label>Label
          <input
            value={item.label}
            onChange={(e) => update({ label: e.target.value })}
            placeholder={page?.title ?? ""}
            maxLength={60}
            required={!item.pageId}
          />
        </label>
      </div>
      <div className="menuactions">{children}</div>
    </div>
  );
}
