// Site typography: the fonts editors can choose and the default size and colour for each part of a page.
import { mix, type DesignColors } from "./design";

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

/** How one part of every page looks. Without a colour of its own it uses that part's default (see roleColors). */
export interface RoleStyle extends FontSetting {
  color?: string; // #rrggbb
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
export type SiteStyle = Record<TextRole, RoleStyle>;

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

/** A part's own colour, or undefined when it uses the default. */
export const ownColor = (s: RoleStyle | undefined): string | undefined =>
  typeof s?.color === "string" && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : undefined;

/**
 * The colour every part of the page shows in. Parts without their own colour follow the
 * design: body text and the header menu use its text colours (kept from before text colours
 * moved here), headings and quotes follow the body text, the site name and page title use the
 * accent colour, buttons are white on the accent and the footer is a softened body colour.
 */
export function roleColors(style: SiteStyle, colors: DesignColors, accent: string): Record<TextRole, string> {
  const body = ownColor(style.body) ?? colors.text;
  const defaults: Record<TextRole, string> = {
    siteName: accent,
    menu: colors.headerText,
    title: accent,
    heading: body,
    subheading: body,
    body,
    quote: body,
    button: "#ffffff",
    footer: mix(body, colors.background, 0.65),
  };
  return Object.fromEntries(
    (Object.keys(defaults) as TextRole[]).map((role) => [role, ownColor(style[role]) ?? defaults[role]])
  ) as Record<TextRole, string>;
}

/**
 * CSS custom properties that let the editor canvas match the site style: --font-<role> and
 * --size-<role> for every part, and --color-<role> for parts with a colour of their own.
 */
export const styleVars = (style: SiteStyle): Record<string, string> =>
  Object.fromEntries(
    (Object.keys(style) as TextRole[]).flatMap((role) => {
      const { family, size } = fontParts(style[role]);
      const color = ownColor(style[role]);
      return [[`--font-${role}`, family], [`--size-${role}`, size], ...(color ? [[`--color-${role}`, color]] : [])];
    })
  );
