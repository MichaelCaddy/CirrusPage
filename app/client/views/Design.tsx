import { useEffect, useMemo, useState } from "react";
import {
  COLOR_LABELS, contrast, HEADERS, LAYOUTS, PATTERNS, patternCss, patternSize, resolveDesign, WIDTHS,
  type Design as DesignSettings, type DesignColors, type Pattern,
} from "../../shared/design";
import {
  DEFAULT_STYLE, FONT_SIZE, FONTS, fontParts, resolveStyle, TEXT_ROLES,
  type FontId, type FontSetting, type SiteStyle, type TextRole,
} from "../../shared/style";
import { TEMPLATES, type SiteTemplate } from "../../shared/templates";
import type { Page, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ImageChooser } from "../blocks/BlockCanvas";
import { homePreview, templatePreview } from "../preview";
import { setUnsavedChanges } from "../router";

type Tab = "templates" | "layout" | "colours" | "fonts";
const TABS: { id: Tab; label: string }[] = [
  { id: "templates", label: "Templates" },
  { id: "layout", label: "Layout" },
  { id: "colours", label: "Colours & background" },
  { id: "fonts", label: "Fonts" },
];

interface Draft {
  accentColor: string;
  design: DesignSettings;
  style: SiteStyle;
}

const fromSite = (site: SiteWithBase): Draft => ({
  accentColor: site.accentColor,
  design: resolveDesign(site.design),
  style: resolveStyle(site.style),
});

export function Design({ site, onSaved }: { site: SiteWithBase; onSaved: (s: SiteWithBase) => void }) {
  const [saved, setSaved] = useState(() => fromSite(site));
  const [draft, setDraft] = useState(saved);
  const [tab, setTab] = useState<Tab>("templates");
  const [pages, setPages] = useState<Page[]>([]);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => {
    setUnsavedChanges(dirty);
    return () => setUnsavedChanges(false);
  }, [dirty]);

  useEffect(() => {
    api.listPages(site.id).then(setPages, (err) => setMessage({ text: errorMessage(err, "Could not load your pages"), error: true }));
  }, [site.id]);

  const preview = useMemo(
    () => homePreview({ ...site, ...draft }, pages, site.publicBase),
    [site, draft, pages]
  );

  const setDesign = (changes: Partial<DesignSettings>) => setDraft({ ...draft, design: { ...draft.design, ...changes } });

  function applyTemplate(t: SiteTemplate) {
    setDraft({ accentColor: t.accentColor, design: t.design, style: resolveStyle(t.style) });
    setMessage({ text: `The ${t.name} look is shown in the preview. Your pages and words are unchanged. Press Save to publish it.` });
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const updated = await api.updateSite(site.id, draft);
      onSaved(updated);
      setSaved(draft);
      setMessage({ text: "Design saved. All pages have been republished." });
    } catch (err) {
      setMessage({ text: errorMessage(err, "Save failed"), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="designpage">
      <div className="heading-row">
        <h1>Design</h1>
        <span className="spacer" />
        {dirty && <span className="muted">Unsaved changes</span>}
        <button disabled={!dirty || busy} onClick={() => { setDraft(saved); setMessage(null); }}>Undo changes</button>
        <button className="primary" disabled={!dirty || busy} onClick={save}>{busy ? "Publishing…" : "Save design"}</button>
      </div>
      {message && <p role="status" className={`notice ${message.error ? "error" : "success"}`}>{message.text}</p>}

      <div className="designgrid">
        <div className="designcontrols">
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="panel stack" role="tabpanel">
            {tab === "templates" && <TemplatePicker siteName={site.name} onPick={applyTemplate} />}
            {tab === "layout" && <LayoutOptions design={draft.design} onChange={setDesign} />}
            {tab === "colours" && (
              <ColourOptions
                site={site}
                accent={draft.accentColor}
                design={draft.design}
                onAccent={(accentColor) => setDraft({ ...draft, accentColor })}
                onChange={setDesign}
              />
            )}
            {tab === "fonts" && (
              <FontOptions
                style={draft.style}
                onChange={(style) => setDraft({ ...draft, style })}
              />
            )}
          </div>
        </div>

        <div className="designpreview">
          <div className="row">
            <strong>Preview of your home page</strong>
            <span className="spacer" />
            <span className="segmented">
              <button className={device === "desktop" ? "active" : ""} onClick={() => setDevice("desktop")}>Computer</button>
              <button className={device === "phone" ? "active" : ""} onClick={() => setDevice("phone")}>Phone</button>
            </span>
          </div>
          <div className={`previewframe ${device}`}>
            {/* sandbox="" gives the preview no script access or same-origin rights. */}
            <iframe title="Design preview" sandbox="" srcDoc={preview} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A small, non-interactive picture of a page. */
export function Thumbnail({ html, title }: { html: string; title: string }) {
  return (
    <div className="thumbframe" aria-hidden="true">
      <iframe title={title} sandbox="" srcDoc={html} tabIndex={-1} loading="lazy" />
    </div>
  );
}

/** The template gallery. Also used when creating a website. */
export function TemplateGrid({ siteName, selected, actionLabel, onPick }: {
  siteName: string;
  selected?: string;
  actionLabel: string;
  onPick: (t: SiteTemplate) => void;
}) {
  const previews = useMemo(
    () => Object.fromEntries(TEMPLATES.map((t) => [t.id, templatePreview(t, siteName || t.name)])),
    [siteName]
  );
  return (
    <div className="templategrid">
      {TEMPLATES.map((t) => (
        <article key={t.id} className={`templatecard ${selected === t.id ? "selected" : ""}`}>
          <Thumbnail html={previews[t.id]} title={`${t.name} example`} />
          <div className="templateinfo">
            <strong>{t.name}</strong>
            <small className="muted">{t.examples}</small>
            <small>
              <span className="swatch" style={{ background: t.accentColor }} />
              <span className="swatch" style={{ background: t.design.colors.background }} />
              <span className="swatch" style={{ background: t.design.colors.surface }} />
              {LAYOUTS[t.design.layout].label}
            </small>
            <button type="button" className={selected === t.id ? "primary" : ""} aria-label={`${actionLabel}: ${t.name}`} onClick={() => onPick(t)}>
              {selected === t.id ? "Selected ✓" : actionLabel}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

function TemplatePicker({ siteName, onPick }: { siteName: string; onPick: (t: SiteTemplate) => void }) {
  return (
    <>
      <p className="muted">
        Pick a look made for your kind of business. It changes the colours, fonts and layout only — your pages, words
        and pictures stay as they are. Nothing goes live until you press <strong>Save design</strong>.
      </p>
      <TemplateGrid siteName={siteName} actionLabel="Try this look" onPick={onPick} />
    </>
  );
}

function Choice<T extends string>({ name, value, options, onChange }: {
  name: string;
  value: T;
  options: Record<T, { label: string; hint: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="choices">
      <legend>{name}</legend>
      {(Object.keys(options) as T[]).map((k) => (
        <label key={k} className={`choice ${value === k ? "selected" : ""}`}>
          <input type="radio" name={name} checked={value === k} onChange={() => onChange(k)} />
          <span><strong>{options[k].label}</strong><small className="muted">{options[k].hint}</small></span>
        </label>
      ))}
    </fieldset>
  );
}

function LayoutOptions({ design, onChange }: { design: DesignSettings; onChange: (d: Partial<DesignSettings>) => void }) {
  return (
    <>
      <Choice name="Page layout" value={design.layout} options={LAYOUTS} onChange={(layout) => onChange({ layout, stickyHeader: layout === "onepage" || design.stickyHeader })} />
      {design.layout === "onepage" && (
        <p className="notice">
          Sections follow the order of your header menu. Change the order in <a href="#/settings">Settings → Header menu</a>.
        </p>
      )}
      <Choice name="Header" value={design.header} options={HEADERS} onChange={(header) => onChange({ header })} />
      <Choice name="Content width" value={design.width} options={WIDTHS} onChange={(width) => onChange({ width })} />
      <label className="checkline">
        <input type="checkbox" checked={design.stickyHeader} onChange={(e) => onChange({ stickyHeader: e.target.checked })} />
        Keep the menu visible while scrolling
      </label>
    </>
  );
}

function ColourOptions({ site, accent, design, onAccent, onChange }: {
  site: SiteWithBase;
  accent: string;
  design: DesignSettings;
  onAccent: (c: string) => void;
  onChange: (d: Partial<DesignSettings>) => void;
}) {
  const c = design.colors;
  const setColor = (k: keyof DesignColors, v: string) => onChange({ colors: { ...c, [k]: v } });
  const warnings = [
    contrast(c.text, c.background) < 4.5 && "Text may be hard to read on the page background.",
    contrast(c.headerText, c.headerBackground) < 4.5 && "Header text may be hard to read on the header background.",
    contrast("#ffffff", accent) < 3 && "White text on buttons and banners may be hard to read with this accent colour.",
  ].filter(Boolean) as string[];

  return (
    <>
      <div className="colorgrid">
        <label>Accent (buttons, links, banners)<input type="color" value={accent} onChange={(e) => onAccent(e.target.value)} /></label>
        {(Object.keys(COLOR_LABELS) as (keyof DesignColors)[]).map((k) => (
          <label key={k}>{COLOR_LABELS[k]}<input type="color" value={c[k]} onChange={(e) => setColor(k, e.target.value)} /></label>
        ))}
      </div>
      {warnings.map((w) => <p key={w} className="notice error">{w}</p>)}

      <fieldset className="choices">
        <legend>Background pattern</legend>
        <div className="patterngrid">
          {(Object.keys(PATTERNS) as Pattern[]).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={design.pattern === p}
              className={`patternswatch ${design.pattern === p ? "selected" : ""}`}
              onClick={() => onChange({ pattern: p })}
            >
              <span style={{ backgroundColor: c.background, backgroundImage: patternCss(p, accent, c.text), backgroundSize: patternSize(p) }} />
              {PATTERNS[p]}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="stack">
        <strong className="fieldlabel">Background picture</strong>
        <small className="muted">Shown behind every page, softened so your words stay easy to read. Replaces the pattern.</small>
        <ImageChooser site={site} src={design.backgroundImage} alt="" hint="" compact onSrc={(backgroundImage) => onChange({ backgroundImage })} />
      </div>
    </>
  );
}

const SAMPLES: Record<TextRole, string> = {
  siteName: "Your site name",
  menu: "Home · About · Contact",
  title: "Page title",
  heading: "A large heading",
  subheading: "A small heading",
  body: "Body text is used for paragraphs, lists and tables.",
  quote: "“A quote from a happy customer.”",
  button: "Button",
  footer: "© 2026 Your site name",
};

const sampleStyle = (f: FontSetting): React.CSSProperties => {
  const { family, size } = fontParts(f);
  return { fontFamily: family, fontSize: size };
};

function FontOptions({ style, onChange }: { style: SiteStyle; onChange: (s: SiteStyle) => void }) {
  const set = (role: TextRole, changes: Partial<FontSetting>) => onChange({ ...style, [role]: { ...style[role], ...changes } });
  return (
    <>
      <p className="muted">
        Choose the font and size for each part of your pages. Text you've given its own font in the page editor keeps it.
      </p>
      <div className="stylelist">
        {(Object.keys(TEXT_ROLES) as TextRole[]).map((role) => (
          <div key={role} className="stylerow">
            <strong className="stylerole">{TEXT_ROLES[role]}</strong>
            <label>
              <span className="visually-hidden">{TEXT_ROLES[role]} font</span>
              <select value={style[role].font} onChange={(e) => set(role, { font: e.target.value as FontId })}>
                {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
              </select>
            </label>
            <label className="sizefield">
              <span className="visually-hidden">{TEXT_ROLES[role]} size</span>
              <input type="number" min={FONT_SIZE.min} max={FONT_SIZE.max} value={style[role].size} onChange={(e) => set(role, { size: Number(e.target.value) })} />
              <span className="muted">px</span>
            </label>
            <span className="stylesample" style={sampleStyle(style[role])}>{SAMPLES[role]}</span>
          </div>
        ))}
      </div>
      <div><button type="button" onClick={() => onChange(DEFAULT_STYLE)}>Reset fonts to defaults</button></div>
    </>
  );
}
