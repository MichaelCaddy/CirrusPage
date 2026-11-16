// Site typography: the fonts editors can choose and the default size for each part of a page.
// Web-safe font stacks only, so published pages load no font files and stay fast and free to serve.

export const FONTS = {
  system: { label: "System sans-serif", stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  arial: { label: "Arial / Helvetica", stack: "Arial, Helvetica, sans-serif" },
  verdana: { label: "Verdana", stack: "Verdana, Geneva, sans-serif" },
  trebuchet: { label: "Trebuchet", stack: '"Trebuchet MS", Tahoma, sans-serif' },
  georgia: { label: "Georgia", stack: "Georgia, serif" },
  times: { label: "Times", stack: '"Times New Roman", Times, serif' },
  palatino: { label: "Palatino", stack: '"Palatino Linotype", Palatino, "Book Antiqua", serif' },
  garamond: { label: "Garamond", stack: 'Garamond, Baskerville, "Baskerville Old Face", serif' },
  mono: { label: "Courier (monospace)", stack: '"Courier New", Courier, monospace' },
} as const;

export type FontId = keyof typeof FONTS;

export interface FontSetting {
  font: FontId;
  size: number; // px
}

/** The parts of a page whose font can be set for the whole site. */
export const TEXT_ROLES = {
  siteName: "Site name",
  menu: "Header menu",
  title: "Page title",
  heading: "Large headings",
  subheading: "Small headings",
  body: "Body text",
  quote: "Quotes",
  button: "Buttons",
  footer: "Footer",
} as const;

export type TextRole = keyof typeof TEXT_ROLES;
export type SiteStyle = Record<TextRole, FontSetting>;

/** Matches the look sites had before styles were configurable. */
export const DEFAULT_STYLE: SiteStyle = {
  siteName: { font: "system", size: 21 },
  menu: { font: "system", size: 16 },
  title: { font: "system", size: 36 },
  heading: { font: "system", size: 27 },
  subheading: { font: "system", size: 21 },
  body: { font: "georgia", size: 18 },
  quote: { font: "georgia", size: 18 },
  button: { font: "system", size: 16 },
  footer: { font: "system", size: 14 },
};

export const FONT_SIZE = { min: 10, max: 96 } as const;

export const isFontId = (v: unknown): v is FontId => typeof v === "string" && Object.prototype.hasOwnProperty.call(FONTS, v);

export const clampSize = (v: unknown, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, FONT_SIZE.min), FONT_SIZE.max) : fallback;
};

/** The site's saved style with defaults filled in for any part it doesn't set. */
export const resolveStyle = (style?: Partial<SiteStyle>): SiteStyle =>
  Object.fromEntries(
    (Object.keys(DEFAULT_STYLE) as TextRole[]).map((role) => [role, style?.[role] ?? DEFAULT_STYLE[role]])
  ) as SiteStyle;

/** CSS values for a font setting. Safe to call with unchecked data, such as an unsaved draft. */
export const fontParts = (f: FontSetting) => ({
  family: (isFontId(f.font) ? FONTS[f.font] : FONTS.system).stack,
  size: `${clampSize(f.size, 16)}px`,
});

export const fontCss = (f: FontSetting): string => {
  const { family, size } = fontParts(f);
  return `font-family:${family};font-size:${size}`;
};

/** CSS custom properties (--font-<role> / --size-<role>) that let the editor canvas match the site style. */
export const styleVars = (style: SiteStyle): Record<string, string> =>
  Object.fromEntries(
    (Object.keys(style) as TextRole[]).flatMap((role) => {
      const { family, size } = fontParts(style[role]);
      return [[`--font-${role}`, family], [`--size-${role}`, size]];
    })
  );
