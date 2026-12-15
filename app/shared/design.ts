// Site design: layout, colours and background. Fonts live in style.ts; the accent colour is
// still SiteSettings.accentColor so older sites keep working unchanged.

export const LAYOUTS = {
  multi: { label: "Separate pages", hint: "Each page has its own address. Best when you have lots to say." },
  onepage: { label: "One scrolling page", hint: "All pages appear as sections on the home page and the menu scrolls to them." },
} as const;

export const HEADERS = {
  classic: { label: "Classic", hint: "Name on the left, menu on the right" },
  centered: { label: "Centred", hint: "Name in the middle, menu underneath" },
} as const;

export const WIDTHS = {
  narrow: { label: "Standard", hint: "Comfortable for reading", px: 720 },
  wide: { label: "Wide", hint: "More room for pictures and columns", px: 1080 },
} as const;

/** Background patterns drawn with CSS, so they cost nothing to host and never need licensing. */
export const PATTERNS = {
  none: "Plain",
  glow: "Soft glow",
  fade: "Colour fade",
  dots: "Dots",
  grid: "Grid",
  diagonal: "Stripes",
} as const;

export type Layout = keyof typeof LAYOUTS;
export type HeaderStyle = keyof typeof HEADERS;
export type Width = keyof typeof WIDTHS;
export type Pattern = keyof typeof PATTERNS;

export interface DesignColors {
  background: string;
  text: string;
  /** Used behind alternate sections, cards and the header menu dropdown. */
  surface: string;
  headerBackground: string;
  headerText: string;
}

export interface Design {
  layout: Layout;
  header: HeaderStyle;
  width: Width;
  stickyHeader: boolean;
  colors: DesignColors;
  pattern: Pattern;
  /** An uploaded image ("media/<file>") or https URL shown behind every page, softened so text stays readable. */
  backgroundImage: string;
}

/** Matches the look sites had before designs were configurable. */
export const DEFAULT_DESIGN: Design = {
  layout: "multi",
  header: "classic",
  width: "narrow",
  stickyHeader: false,
  colors: {
    background: "#ffffff",
    text: "#1f2937",
    surface: "#f6f7f9",
    headerBackground: "#ffffff",
    headerText: "#1f2937",
  },
  pattern: "none",
  backgroundImage: "",
};

export const COLOR_LABELS: Record<keyof DesignColors, string> = {
  background: "Page background",
  text: "Text",
  surface: "Alternate sections",
  headerBackground: "Header background",
  headerText: "Header text",
};

export const isHexColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

const pick = <T extends string>(options: Record<T, unknown>, v: unknown, fallback: T): T =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(options, v) ? (v as T) : fallback;

/** A complete design from saved or unchecked data, using defaults for anything missing or invalid. */
export function resolveDesign(d?: Partial<Design> | null): Design {
  const c: Partial<DesignColors> = d?.colors ?? {};
  const color = (k: keyof DesignColors) => (isHexColor(c[k]) ? c[k]! : DEFAULT_DESIGN.colors[k]);
  return {
    layout: pick(LAYOUTS, d?.layout, DEFAULT_DESIGN.layout),
    header: pick(HEADERS, d?.header, DEFAULT_DESIGN.header),
    width: pick(WIDTHS, d?.width, DEFAULT_DESIGN.width),
    stickyHeader: d?.stickyHeader === true,
    colors: {
      background: color("background"),
      text: color("text"),
      surface: color("surface"),
      headerBackground: color("headerBackground"),
      headerText: color("headerText"),
    },
    pattern: pick(PATTERNS, d?.pattern, DEFAULT_DESIGN.pattern),
    backgroundImage: typeof d?.backgroundImage === "string" ? d.backgroundImage.slice(0, 500) : "",
  };
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const rgba = (hex: string, alpha: number) => `rgba(${rgb(hex).join(",")},${alpha})`;

/** `hex` at `alpha` opacity over `under`, as a solid #rrggbb (what rgba() looks like on that background). */
export const mix = (hex: string, under: string, alpha: number): string => {
  const [a, b] = [rgb(hex), rgb(under)];
  return `#${a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;
};

/** WCAG contrast ratio between two colours, 1 (none) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = rgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Whether white text reads better than black on this colour. */
export const isDark = (hex: string): boolean => contrast(hex, "#ffffff") > contrast(hex, "#000000");

/** The CSS background layers for a pattern, tinted with the site's colours. */
export function patternCss(p: Pattern, accent: string, text: string): string {
  switch (p) {
    case "none": return "none";
    case "glow": return `radial-gradient(circle at 12% 0%,${rgba(accent, 0.16)},transparent 42%),radial-gradient(circle at 92% 18%,${rgba(accent, 0.1)},transparent 38%)`;
    case "fade": return `linear-gradient(180deg,${rgba(accent, 0.13)},transparent 640px)`;
    case "dots": return `radial-gradient(${rgba(text, 0.1)} 1px,transparent 1.6px)`;
    case "grid": return `linear-gradient(${rgba(text, 0.05)} 1px,transparent 1px),linear-gradient(90deg,${rgba(text, 0.05)} 1px,transparent 1px)`;
    case "diagonal": return `repeating-linear-gradient(45deg,${rgba(accent, 0.06)} 0 2px,transparent 2px 16px)`;
  }
}

export const patternSize = (p: Pattern): string => (p === "dots" ? "22px 22px" : p === "grid" ? "32px 32px" : "auto");
