// Shared by the server (publishing) and the client (editor + live preview).
// Keep this folder free of Node and browser APIs.
import type { Design } from "./design";
import type { SocialLink } from "./social";
import type { FontSetting, SiteStyle } from "./style";

/** One cell of a table block. Either part can be blank; both show image above text. */
export interface TableCell {
  src: string; // image, same format as an image block's src
  alt: string;
  text: string; // supports the inline **bold**, *italic* and [link](url) syntax
  background?: string; // #rrggbb behind the cell; text turns white on dark colours
}

/** Limits for table blocks, shared by the editor and the server. */
export const TABLE_LIMITS = { maxColumns: 4, maxRows: 20 } as const;

/** The space between a table's cells. */
export const TABLE_SPACING = {
  none: { label: "None", rem: 0 },
  small: { label: "Small", rem: 0.5 },
  medium: { label: "Medium", rem: 1 },
  large: { label: "Large", rem: 1.5 },
} as const;

export type TableSpacing = keyof typeof TABLE_SPACING;
export type TableCorners = "square" | "rounded";

/** A table's spacing. Tables saved before it could be chosen keep theirs: none with borders, large without. */
export const tableSpacing = (b: { borders: boolean; spacing?: TableSpacing }): TableSpacing =>
  b.spacing && b.spacing in TABLE_SPACING ? b.spacing : b.borders ? "none" : "large";

/** One picture in a carousel block. */
export interface CarouselSlide {
  src: string; // same format as an image block's src
  alt: string;
}

/** Limits for carousel blocks, shared by the editor and the server. Intervals are in seconds. */
export const CAROUSEL_LIMITS = { maxSlides: 12, minInterval: 1, maxInterval: 60, defaultInterval: 5 } as const;

/** One question and its answer in an FAQ block. */
export interface FaqItem {
  question: string; // plain text, shown as the clickable heading
  answer: string; // supports the inline **bold**, *italic* and [link](url) syntax; blank lines start new paragraphs
}

/** Limits for FAQ blocks, shared by the editor and the server. */
export const FAQ_LIMITS = { maxItems: 50, maxQuestion: 300, maxAnswer: 5000 } as const;

/**
 * Text blocks can carry their own font. When set it holds both the font and the size, so
 * later changes to the site's style leave that block exactly as the editor chose.
 */
type Styled = { font?: FontSetting };

/**
 * A picture behind a block. The tint sits between the picture and the content so text stays
 * readable: "dark" darkens it and switches the text to white, "light" fades it towards the page
 * colour, "none" shows the picture as it is.
 */
export interface BlockBackground {
  image: string; // same format as an image block's src
  tint: BackgroundTint;
}

export type BackgroundTint = "dark" | "light" | "none";

/** Every block except the cover banner, which has its own background picture, can carry one. */
type Bg = { background?: BlockBackground };

/** Where a block's content sits across the page. */
export type ContentAlign = "left" | "center" | "right";

/** Blocks whose content can be aligned. Left is the default and isn't stored. */
type Aligned = { align?: ContentAlign };

export type Block =
  | ({ id: string; type: "heading"; text: string; level: 2 | 3 } & Styled & Bg & Aligned)
  | ({ id: string; type: "paragraph"; text: string } & Styled & Bg & Aligned)
  | ({ id: string; type: "image"; src: string; alt: string } & Bg & Aligned)
  // Slides through its pictures one after another, pausing `interval` seconds on each.
  | ({ id: string; type: "carousel"; slides: CarouselSlide[]; interval: number } & Bg)
  | ({ id: string; type: "button"; label: string; url: string } & Styled & Bg & Aligned)
  | ({ id: string; type: "list"; ordered: boolean; items: string[] } & Styled & Bg & Aligned)
  | ({ id: string; type: "quote"; text: string; cite: string } & Styled & Bg & Aligned)
  | ({ id: string; type: "divider" } & Bg)
  // Questions that each expand to show their answer when clicked.
  | ({ id: string; type: "faq"; items: FaqItem[] } & Styled & Bg & Aligned)
  // Lays images and text out side by side. Every row has exactly `columns` cells.
  | ({
      id: string;
      type: "table";
      columns: number;
      borders: boolean;
      /** Square unless set. Rounds the table's outline, or each cell's when they're spaced apart. */
      corners?: TableCorners;
      spacing?: TableSpacing;
      rows: TableCell[][];
    } & Styled & Bg & Aligned)
  // A full-width banner with a background picture (or the accent colour), big heading and a button.
  | {
      id: string;
      type: "cover";
      heading: string;
      text: string;
      buttonLabel: string;
      buttonUrl: string;
      image: string;
      height: CoverHeight;
      align: ContentAlign;
    };

export type CoverHeight = "small" | "medium" | "large";

export type BlockType = Block["type"];

/** One link in the site's header menu: either one of the site's pages or any other URL. */
export interface MenuLink {
  id: string;
  label: string; // blank on a page link means "use the page's title"
  pageId?: string;
  url?: string;
}

/**
 * A top-level menu link, optionally with sub items shown on hover. Sub items are plain
 * MenuLinks, so the menu can only ever be one level deep.
 */
export interface MenuItem extends MenuLink {
  children?: MenuLink[];
}

/** Most items a header menu can hold, and most sub items under any one item. */
export const MAX_MENU_ITEMS = 20;

export interface SiteSettings {
  name: string;
  tagline: string;
  accentColor: string; // #rrggbb
  footerText: string;
  /** Custom header menu shared by every page. When unset, all published pages are listed automatically. */
  menu?: MenuItem[];
  /** Icons linking to the site's social media, shown in the top right of every page. */
  social?: SocialLink[];
  /** Fonts and sizes for each part of every page. When unset (or for parts it omits), defaults apply. */
  style?: Partial<SiteStyle>;
  /** Layout, colours and background. When unset (or for parts it omits), defaults apply. */
  design?: Partial<Design>;
}

/** The one website this installation hosts. */
export interface Site extends SiteSettings {
  createdAt: string;
}

export type PageStatus = "draft" | "published" | "trash";

export interface Page {
  id: string;
  title: string;
  slug: string; // "home" is exported as the site's index.html
  status: PageStatus;
  blocks: Block[];
  updatedAt: string;
}

export interface Revision {
  id: string;
  pageId: string;
  title: string;
  blocks: Block[];
  savedAt: string;
}

/**
 * Uploads are pictures, which pages show, or any other file (PDF, Word, zip, installer…), which
 * pages link to.
 */
export type MediaKind = "image" | "file";

export const mediaKind = (file: string): MediaKind => (/\.(png|jpe?g|webp|gif)$/i.test(file) ? "image" : "file");

/** Largest upload of each kind, enforced by S3 itself through the upload policy. */
export const MAX_UPLOAD_BYTES: Record<MediaKind, number> = { image: 10 * 1024 * 1024, file: 100 * 1024 * 1024 };

export interface MediaItem {
  file: string;
  kind: MediaKind;
  src: string; // value to store on an image block, "media/<file>"
  url: string; // address to link to, "/media/<file>"
  size: number;
  uploadedAt: string;
}

/** A resolved header link: a page (by slug) or an external URL. */
export interface NavLink {
  title: string;
  slug?: string;
  url?: string;
}

/** A top-level header link. With neither slug nor url it is a plain label that only opens its sub items. */
export interface NavItem extends NavLink {
  children?: NavLink[];
}

export type BulkAction = "trash" | "restore" | "publish" | "draft" | "delete";

/** Administrators can also manage users. Logins made with scripts/create-user.ts are administrators. */
export type UserRole = "admin" | "editor";

/** A login as the admin app sees it. The password hash never leaves the server. */
export interface UserSummary {
  email: string;
  role: UserRole;
  disabled: boolean;
  createdAt?: string;
}

/** A DNS record the site owner adds at their DNS provider. */
export interface DnsRecord {
  type: "CNAME";
  name: string;
  value: string;
  /** Validation records only: ACM has seen this record. */
  verified?: boolean;
}

/** Where the custom domain's certificate is: ACM checks the validation records, then issues it. */
export type CertificateStatus = "requested" | "pending" | "issued" | "failed";

/** The website's own domain, added on the admin app's Domain page. */
export interface CustomDomain {
  /** The first is the main address; a second is the www. form when the owner asked for it. */
  names: string[];
  certificate: CertificateStatus;
  /** Why the certificate failed, in ACM's words. */
  failureReason?: string;
  /** Proves ownership to ACM. Empty for a few seconds after the domain is added. */
  validationRecords: DnsRecord[];
  /** Sends visitors to CloudFront. Needed once the domain is connected. */
  trafficRecords: DnsRecord[];
  /** CloudFront answers for these names with the domain's certificate. */
  connected: boolean;
  /** CloudFront has finished rolling the latest change out to all its locations. */
  deployed: boolean;
  /** A reason connecting failed, e.g. the name is in use on another CloudFront distribution. */
  problem?: string;
  requestedAt: string;
}

export interface DomainInfo {
  /** The distribution's own address (dxxxx.cloudfront.net), where traffic records point. */
  cloudFrontDomain: string;
  domain: CustomDomain | null;
  /**
   * Names set on the distribution by the instance's deployment settings (instances/<name>.json)
   * rather than this page. While there are any, a domain can't be added here.
   */
  deploymentDomains: string[];
}
