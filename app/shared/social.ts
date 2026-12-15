// Social media links shown as icons in the top right of every page's header.
// The icons are simple line drawings (24 x 24, drawn with the current text colour), inlined so
// published pages load no icon files or fonts.

export const SOCIAL_NETWORKS = {
  facebook: {
    label: "Facebook",
    placeholder: "https://facebook.com/yourpage",
    icon: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  },
  instagram: {
    label: "Instagram",
    placeholder: "https://instagram.com/yourname",
    icon: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
  },
  x: {
    label: "X (Twitter)",
    placeholder: "https://x.com/yourname",
    icon: '<path d="M4 4h4.5L20 20h-4.5z"/><path d="M4 20l6.6-7.2M20 4l-6.6 7.2"/>',
  },
  linkedin: {
    label: "LinkedIn",
    placeholder: "https://linkedin.com/company/yourcompany",
    icon: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>',
  },
  youtube: {
    label: "YouTube",
    placeholder: "https://youtube.com/@yourchannel",
    icon: '<path d="M22.5 6.4a2.8 2.8 0 0 0-1.9-2C18.9 4 12 4 12 4s-6.9 0-8.6.5a2.8 2.8 0 0 0-1.9 2A29 29 0 0 0 1 12a29 29 0 0 0 .5 5.6 2.8 2.8 0 0 0 1.9 1.9c1.7.5 8.6.5 8.6.5s6.9 0 8.6-.5a2.8 2.8 0 0 0 1.9-1.9A29 29 0 0 0 23 12a29 29 0 0 0-.5-5.6z"/><path d="M9.8 15.3l5.7-3.3-5.7-3.3z"/>',
  },
  tiktok: {
    label: "TikTok",
    placeholder: "https://tiktok.com/@yourname",
    icon: '<path d="M9 12a4 4 0 1 0 4 4V2a5 5 0 0 0 5 5"/>',
  },
  whatsapp: {
    label: "WhatsApp",
    placeholder: "https://wa.me/61400000000",
    icon: '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2-5.3A8.5 8.5 0 1 1 21 11.5z"/>',
  },
  email: {
    label: "Email",
    placeholder: "hello@yourbusiness.com",
    icon: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/>',
  },
  website: {
    label: "Other website",
    placeholder: "https://",
    icon: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 4 10 15 15 0 0 1-4 10 15 15 0 0 1-4-10 15 15 0 0 1 4-10z"/>',
  },
} as const;

export type SocialNetwork = keyof typeof SOCIAL_NETWORKS;

export interface SocialLink {
  network: SocialNetwork;
  url: string; // https:// address, or mailto: for email
}

export const MAX_SOCIAL_LINKS = 12;

export const isSocialNetwork = (v: unknown): v is SocialNetwork =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(SOCIAL_NETWORKS, v);

/**
 * The address a link should be saved as, or null when it isn't usable. Email accepts a bare
 * address; every other network needs a web address.
 */
export function socialUrl(network: SocialNetwork, value: string): string | null {
  const v = value.trim();
  if (network === "email") {
    const address = v.replace(/^mailto:/i, "");
    return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(address) ? `mailto:${address}` : null;
  }
  return /^https?:\/\/[^\s<>"]+\.[^\s<>"]+$/i.test(v) ? v : null;
}

/** An icon as inline SVG. Decorative: the link around it carries the network's name. */
export const socialIcon = (network: SocialNetwork): string =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SOCIAL_NETWORKS[network].icon}</svg>`;
