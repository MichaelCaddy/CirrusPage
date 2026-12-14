// The CirrusPage mark: a page with a cloud on it, on the admin app's brand blue (--brand in
// client/styles.css). Used as the admin app's favicon and beside the name in its header.
export const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<rect width="64" height="64" rx="14" fill="#2f62d9"/>' +
  '<path d="M20 11h17l11 11v29a2 2 0 0 1-2 2H20a2 2 0 0 1-2-2V13a2 2 0 0 1 2-2z" fill="#fff"/>' +
  '<path d="M37 11v9a2 2 0 0 0 2 2h9z" fill="#b9cbf4"/>' +
  '<g fill="#2f62d9"><circle cx="28.5" cy="38" r="4.5"/><circle cx="34" cy="34.5" r="6"/>' +
  '<circle cx="39.5" cy="38.5" r="4"/><rect x="28.5" y="36" width="11" height="6.5"/></g>' +
  "</svg>";

export const LOGO_DATA_URI = `data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}`;
