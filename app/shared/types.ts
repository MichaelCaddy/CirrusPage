// Shared by the server (publishing) and the client (editor + live preview).
// Keep this folder free of Node and browser APIs.
import type { Design } from "./design";
import type { FontSetting, SiteStyle } from "./style";

/** One cell of a table block. Either part can be blank; both show image above text. */
export interface TableCell {
  src: string; // image, same format as an image block's src
  alt: string;
  text: string; // supports the inline **bold**, *italic* and [link](url) syntax
}

/** Limits for table blocks, shared by the editor and the server. */
export const TABLE_LIMITS = { maxColumns: 4, maxRows: 20 } as const;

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

export type Block =
  | ({ id: string; type: "heading"; text: string; level: 2 | 3 } & Styled & Bg)
  | ({ id: string; type: "paragraph"; text: string } & Styled & Bg)
  | ({ id: string; type: "image"; src: string; alt: string } & Bg)
  | ({ id: string; type: "button"; label: string; url: string } & Styled & Bg)
  | ({ id: string; type: "list"; ordered: boolean; items: string[] } & Styled & Bg)
  | ({ id: string; type: "quote"; text: string; cite: string } & Styled & Bg)
  | ({ id: string; type: "divider" } & Bg)
  // Lays images and text out side by side. Every row has exactly `columns` cells.
  | ({ id: string; type: "table"; columns: number; borders: boolean; rows: TableCell[][] } & Styled & Bg)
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
      align: "center" | "left";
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

export interface MediaItem {
  file: string;
  src: string; // value to store on an image block, "media/<file>"
  url: string;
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
