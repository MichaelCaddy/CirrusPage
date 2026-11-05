// Shared by the server (publishing) and the client (editor + live preview).
// Keep this folder free of Node and browser APIs.

export type Block =
  | { id: string; type: "heading"; text: string; level: 2 | 3 }
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "image"; src: string; alt: string }
  | { id: string; type: "button"; label: string; url: string }
  | { id: string; type: "list"; ordered: boolean; items: string[] }
  | { id: string; type: "quote"; text: string; cite: string }
  | { id: string; type: "divider" };

export type BlockType = Block["type"];

export interface SiteSettings {
  name: string;
  tagline: string;
  accentColor: string; // #rrggbb
  footerText: string;
}

export interface Site extends SiteSettings {
  id: string;
  createdAt: string;
}

/** A site as returned by the API, with the public URL it is served from. */
export type SiteWithBase = Site & { publicBase: string };

export type PageStatus = "draft" | "published" | "trash";

export interface Page {
  id: string;
  siteId: string;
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

export interface NavItem {
  title: string;
  slug: string;
}

export type BulkAction = "trash" | "restore" | "publish" | "draft" | "delete";
