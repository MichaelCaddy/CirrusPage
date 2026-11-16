// Ready-made starting points for common small businesses. Each sets the look (colours, fonts,
// layout, background) and, for a new site, adds starter pages with example wording to replace.
// The page plans follow what small-business sites most need: a banner with one clear action,
// services, reviews, and contact details with a tap-to-call number. Buttons use "page:<slug>"
// links so they work in either layout.
import { DEFAULT_DESIGN, type Design } from "./design";
import type { SiteStyle } from "./style";
import type { Block, TableCell } from "./types";

type Distribute<T> = T extends unknown ? Omit<T, "id"> : never;
/** A block without an id; ids are added when a site is created from the template. */
export type TemplateBlock = Distribute<Block>;

export interface TemplatePage {
  title: string;
  slug: string;
  blocks: TemplateBlock[];
}

export interface SiteTemplate {
  id: string;
  name: string;
  /** The kinds of business it suits, shown to help people choose. */
  examples: string;
  tagline: string;
  accentColor: string;
  design: Design;
  style: Partial<SiteStyle>;
  /** "{name}" is replaced with the site's name. The first page is always the home page. */
  pages: TemplatePage[];
}

// ---------- helpers that keep the page plans readable ----------
const h = (text: string, level: 2 | 3 = 2): TemplateBlock => ({ type: "heading", text, level });
const p = (text: string): TemplateBlock => ({ type: "paragraph", text });
const btn = (label: string, url: string): TemplateBlock => ({ type: "button", label, url });
const list = (...items: string[]): TemplateBlock => ({ type: "list", ordered: false, items });
const quote = (text: string, cite: string): TemplateBlock => ({ type: "quote", text, cite });
const cover = (heading: string, text: string, buttonLabel: string, buttonUrl: string, height: "small" | "medium" | "large" = "large"): TemplateBlock =>
  ({ type: "cover", heading, text, buttonLabel, buttonUrl, image: "", height, align: "center" });
const cell = (text: string): TableCell => ({ src: "", alt: "", text });
/** Side-by-side cards, e.g. three services. */
const cards = (borders: boolean, ...texts: string[]): TemplateBlock =>
  ({ type: "table", columns: Math.min(texts.length, 3), borders, rows: chunk(texts.map(cell), Math.min(texts.length, 3)) });
const chunk = <T,>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

const PHONE = "tel:+61000000000";
const reviews = (...pairs: [string, string][]) =>
  cards(true, ...pairs.map(([text, who]) => `*“${text}”*\n\n**${who}**`));
const contact = (extra: string) => [
  p(`**Phone:** [00 0000 0000](${PHONE})\n**Email:** [hello@example.com](mailto:hello@example.com)\n**Address:** 1 Example Street, Your Town`),
  p(extra),
  btn("Call us now", PHONE),
];

const design = (d: Partial<Design> & { colors?: Partial<Design["colors"]> }): Design => ({
  ...DEFAULT_DESIGN,
  ...d,
  colors: { ...DEFAULT_DESIGN.colors, ...d.colors },
});

export const TEMPLATES: SiteTemplate[] = [
  {
    id: "cafe",
    name: "Café & Restaurant",
    examples: "Cafés, restaurants, bakeries, food trucks, bars",
    tagline: "Good food, made fresh every day",
    accentColor: "#b45309",
    design: design({
      layout: "onepage",
      header: "centered",
      stickyHeader: true,
      colors: { background: "#fffaf3", text: "#3b2a1a", surface: "#f6ead8", headerBackground: "#fffaf3", headerText: "#3b2a1a" },
      pattern: "none",
    }),
    style: {
      siteName: { font: "palatino", size: 28 },
      heading: { font: "palatino", size: 32 },
      subheading: { font: "palatino", size: 22 },
      body: { font: "georgia", size: 18 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Welcome to {name}", "Fresh coffee, seasonal food and a friendly welcome.", "See our menu", "page:menu"),
        p("Tell people what makes you special in a sentence or two: local ingredients, family recipes, the best coffee in town."),
      ] },
      { title: "Menu", slug: "menu", blocks: [
        cards(false, "**Breakfast**\n\nSmashed avocado on sourdough — $16\nBig breakfast — $22\nHousemade granola — $12",
          "**Lunch**\n\nSoup of the day — $14\nChicken burger — $19\nSeasonal salad — $17",
          "**Drinks**\n\nCoffee — from $4.50\nFresh juices — $8\nLoose-leaf tea — $5"),
        p("Ask our team about gluten-free and vegan options."),
      ] },
      { title: "About", slug: "about", blocks: [
        p("Share your story: how you started, who's in the kitchen, and what you care about."),
        reviews(["Best brunch in the neighbourhood.", "Alex, regular"], ["Lovely staff and amazing coffee.", "Priya, local"], ["We come every weekend!", "The Nguyen family"]),
      ] },
      { title: "Visit us", slug: "visit", blocks: [
        h("Opening hours", 3),
        list("Monday–Friday: 7am – 3pm", "Saturday: 8am – 3pm", "Sunday: 8am – 2pm"),
        h("Find us", 3),
        ...contact("Bookings for groups of 6 or more — just give us a call."),
      ] },
    ],
  },
  {
    id: "salon",
    name: "Salon & Beauty",
    examples: "Hair salons, barbers, beauty and nail studios, day spas, massage",
    tagline: "Look good, feel great",
    accentColor: "#be185d",
    design: design({
      layout: "onepage",
      header: "centered",
      stickyHeader: true,
      colors: { background: "#fffafb", text: "#3f2a33", surface: "#fbe9f0", headerBackground: "#fffafb", headerText: "#3f2a33" },
      pattern: "glow",
    }),
    style: {
      siteName: { font: "garamond", size: 30 },
      title: { font: "garamond", size: 40 },
      heading: { font: "garamond", size: 34 },
      subheading: { font: "garamond", size: 24 },
      body: { font: "arial", size: 17 },
      menu: { font: "arial", size: 15 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("{name}", "Relax, unwind and leave feeling your best.", "Book an appointment", PHONE),
      ] },
      { title: "Services & prices", slug: "services", blocks: [
        cards(true, "**Hair**\n\nCut & style — from $65\nColour — from $120\nBlow-dry — $45",
          "**Beauty**\n\nBrows — $30\nLash lift — $85\nFacial — from $90",
          "**Nails**\n\nManicure — $45\nPedicure — $60\nGel polish — $55"),
        p("Prices are a guide. We'll confirm yours at your appointment."),
      ] },
      { title: "Reviews", slug: "reviews", blocks: [
        reviews(["I always leave feeling amazing.", "Sarah"], ["The most relaxing hour of my week.", "Mel"], ["Friendly, professional and so talented.", "Jordan"]),
      ] },
      { title: "Book", slug: "book", blocks: [
        h("Opening hours", 3),
        list("Tuesday–Friday: 9am – 7pm", "Saturday: 8am – 4pm", "Sunday & Monday: closed"),
        ...contact("Running late or need to change your booking? Please call us at least 24 hours ahead."),
      ] },
    ],
  },
  {
    id: "trades",
    name: "Trades & Home Services",
    examples: "Plumbers, electricians, builders, landscapers, cleaners, painters",
    tagline: "Reliable, licensed and local",
    accentColor: "#ea580c",
    design: design({
      layout: "multi",
      header: "classic",
      width: "wide",
      stickyHeader: true,
      colors: { background: "#ffffff", text: "#1f2937", surface: "#f3f4f6", headerBackground: "#111827", headerText: "#f9fafb" },
      pattern: "diagonal",
    }),
    style: {
      siteName: { font: "arial", size: 22 },
      title: { font: "arial", size: 38 },
      heading: { font: "arial", size: 28 },
      body: { font: "arial", size: 17 },
      button: { font: "arial", size: 17 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Fast, friendly, fixed right the first time", "Servicing your area 7 days a week. Free quotes, no call-out surprises.", "Call for a free quote", PHONE),
        h("What we do"),
        cards(true, "**Repairs**\n\nLeaks, faults and breakdowns sorted quickly.", "**Installations**\n\nNew fittings and upgrades done properly.", "**Emergencies**\n\nUrgent help when you need it most."),
        h("Why choose us"),
        list("Fully licensed and insured", "Upfront, fixed pricing", "We turn up on time and clean up after ourselves"),
        reviews(["Arrived within the hour and fixed it fast.", "Dave, homeowner"], ["Fair price and great workmanship.", "Lisa, landlord"]),
      ] },
      { title: "Services", slug: "services", blocks: [
        p("List your main services so customers (and search engines) know exactly what you do."),
        h("Repairs", 3), p("Describe the repairs you handle."),
        h("Installations", 3), p("Describe what you install and the brands you work with."),
        h("Maintenance", 3), p("Regular servicing keeps small problems from becoming big ones."),
        btn("Get a free quote", "page:contact"),
      ] },
      { title: "About us", slug: "about", blocks: [
        p("Introduce yourself and your team, how long you've been in business and the areas you cover."),
        list("Licence number: 000000", "Fully insured", "Member of your industry association"),
      ] },
      { title: "Contact", slug: "contact", blocks: [
        ...contact("We cover your town and surrounding suburbs. Emergency call-outs available."),
      ] },
    ],
  },
  {
    id: "clinic",
    name: "Health Clinic",
    examples: "Dentists, physios, chiropractors, GPs, vets, counsellors",
    tagline: "Caring for you and your family",
    accentColor: "#0f766e",
    design: design({
      layout: "multi",
      header: "classic",
      width: "wide",
      colors: { background: "#ffffff", text: "#1e293b", surface: "#effaf8", headerBackground: "#ffffff", headerText: "#1e293b" },
      pattern: "fade",
    }),
    style: {
      siteName: { font: "trebuchet", size: 22 },
      title: { font: "trebuchet", size: 36 },
      heading: { font: "trebuchet", size: 27 },
      subheading: { font: "trebuchet", size: 20 },
      body: { font: "verdana", size: 16 },
      menu: { font: "trebuchet", size: 16 },
      button: { font: "trebuchet", size: 16 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Gentle, expert care", "New patients welcome. Same-week appointments available.", "Book an appointment", PHONE, "medium"),
        h("How we can help"),
        cards(true, "**Check-ups**\n\nRoutine care to keep you healthy.", "**Treatment**\n\nPersonalised plans for your needs.", "**Advice**\n\nClear answers and practical support."),
        reviews(["Professional and genuinely caring.", "Patient review"], ["They made me feel completely at ease.", "Patient review"]),
      ] },
      { title: "Services", slug: "services", blocks: [
        p("Describe each service, who it's for and what to expect at the first visit."),
        h("Treatments", 3), list("Treatment one", "Treatment two", "Treatment three"),
        h("Fees & health funds", 3), p("Explain your fees, rebates and the payment options you accept."),
      ] },
      { title: "Our team", slug: "team", blocks: [
        cards(false, "**Dr Alex Smith**\n\nPrincipal practitioner with 15 years' experience.", "**Sam Lee**\n\nPractitioner with a special interest in sports injuries.", "**Jo Brown**\n\nPractice manager — here to help with bookings."),
      ] },
      { title: "Contact", slug: "contact", blocks: [
        h("Opening hours", 3),
        list("Monday–Friday: 8am – 6pm", "Saturday: 9am – 1pm"),
        ...contact("Parking is available on site, with wheelchair access via the front entrance."),
      ] },
    ],
  },
  {
    id: "professional",
    name: "Professional Services",
    examples: "Accountants, lawyers, consultants, real estate agents, financial advisers",
    tagline: "Clear advice you can trust",
    accentColor: "#1e3a8a",
    design: design({
      layout: "multi",
      header: "classic",
      width: "wide",
      colors: { background: "#ffffff", text: "#111827", surface: "#f5f7fb", headerBackground: "#ffffff", headerText: "#111827" },
      pattern: "none",
    }),
    style: {
      siteName: { font: "times", size: 24 },
      title: { font: "times", size: 40 },
      heading: { font: "times", size: 30 },
      subheading: { font: "times", size: 22 },
      body: { font: "arial", size: 17 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Advice that helps your business grow", "Practical, plain-English guidance from people who know your industry.", "Book a free consultation", "page:contact", "medium"),
        h("How we help"),
        cards(true, "**For individuals**\n\nTax, planning and peace of mind.", "**For small business**\n\nCompliance, growth and strategy.", "**One-off projects**\n\nExpert help exactly when you need it."),
        reviews(["Responsive, thorough and great value.", "Owner, local retailer"], ["They made a complicated process simple.", "Private client"]),
      ] },
      { title: "Services", slug: "services", blocks: [
        h("What we offer", 3), list("Service one", "Service two", "Service three"),
        h("How it works", 3), list("Free first meeting to understand your needs", "A clear written quote — no surprises", "Ongoing support whenever you need it"),
      ] },
      { title: "About", slug: "about", blocks: [
        p("Introduce your firm, your experience and the qualifications your clients should know about."),
        quote("Our goal is simple: to give advice we'd be happy to receive ourselves.", "Founder"),
      ] },
      { title: "Contact", slug: "contact", blocks: [
        ...contact("Appointments available in person, by phone or by video call."),
      ] },
    ],
  },
  {
    id: "fitness",
    name: "Fitness & Wellness",
    examples: "Personal trainers, gyms, yoga and pilates studios, coaches",
    tagline: "Stronger every week",
    accentColor: "#22c55e",
    design: design({
      layout: "onepage",
      header: "classic",
      width: "wide",
      stickyHeader: true,
      colors: { background: "#0f172a", text: "#e2e8f0", surface: "#1e293b", headerBackground: "#0b1222", headerText: "#f1f5f9" },
      pattern: "glow",
    }),
    style: {
      siteName: { font: "trebuchet", size: 24 },
      title: { font: "trebuchet", size: 42 },
      heading: { font: "trebuchet", size: 34 },
      subheading: { font: "trebuchet", size: 22 },
      body: { font: "verdana", size: 16 },
      button: { font: "trebuchet", size: 17 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Train smarter. Feel stronger.", "Small groups and one-on-one coaching for every fitness level.", "Book a free trial", "page:join"),
      ] },
      { title: "Classes", slug: "classes", blocks: [
        cards(true, "**Strength**\n\nMon, Wed, Fri — 6am & 6pm", "**HIIT**\n\nTue & Thu — 6am & 5:30pm", "**Yoga & mobility**\n\nSat — 8am"),
      ] },
      { title: "Pricing", slug: "pricing", blocks: [
        cards(true, "**Casual**\n\n$25 per class", "**Unlimited**\n\n$45 per week", "**Personal training**\n\nFrom $80 per session"),
      ] },
      { title: "Results", slug: "results", blocks: [
        reviews(["Lost 10kg and gained so much confidence.", "Chris, member"], ["The coaches really care.", "Ana, member"], ["Best community I've trained with.", "Tom, member"]),
      ] },
      { title: "Join", slug: "join", blocks: [
        p("Your first class is free. Call or email and we'll get you started."),
        ...contact("No lock-in contracts. Cancel any time."),
      ] },
    ],
  },
  {
    id: "creative",
    name: "Photographer & Creative",
    examples: "Photographers, designers, artists, makers, wedding and event services",
    tagline: "Moments worth keeping",
    accentColor: "#18181b",
    design: design({
      layout: "multi",
      header: "centered",
      width: "wide",
      colors: { background: "#fafafa", text: "#18181b", surface: "#f0f0f0", headerBackground: "#fafafa", headerText: "#18181b" },
      pattern: "none",
    }),
    style: {
      siteName: { font: "garamond", size: 32 },
      title: { font: "garamond", size: 44 },
      heading: { font: "garamond", size: 32 },
      subheading: { font: "garamond", size: 24 },
      body: { font: "arial", size: 16 },
      menu: { font: "arial", size: 14 },
      footer: { font: "arial", size: 13 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("{name}", "Natural, honest photography for weddings, families and brands.", "View my work", "page:portfolio"),
        p("Add a short welcome here, then show off your best work below — open the table and add your photos."),
        cards(false, "Your best photo", "Another favourite", "One more"),
      ] },
      { title: "Portfolio", slug: "portfolio", blocks: [
        p("Add photos to each cell to build a gallery. Use the table's settings to choose 2, 3 or 4 columns."),
        cards(false, "Weddings", "Families", "Brands", "Events", "Portraits", "Details"),
      ] },
      { title: "About", slug: "about", blocks: [
        p("Introduce yourself, your style and what clients can expect when they work with you."),
        reviews(["Every photo is a treasure.", "Emma & James"], ["Relaxed, creative and so easy to work with.", "Local business owner"]),
      ] },
      { title: "Contact", slug: "contact", blocks: [
        p("Tell me about your plans and I'll get back to you within one business day."),
        p("**Email:** [hello@example.com](mailto:hello@example.com)\n**Phone:** [00 0000 0000](tel:+61000000000)"),
        btn("Email me", "mailto:hello@example.com"),
      ] },
    ],
  },
  {
    id: "shop",
    name: "Shop & Boutique",
    examples: "Gift shops, florists, boutiques, garden centres, local makers",
    tagline: "Thoughtful gifts and everyday treasures",
    accentColor: "#15803d",
    design: design({
      layout: "multi",
      header: "centered",
      width: "wide",
      colors: { background: "#fbfdf8", text: "#1c2a1f", surface: "#eef6e8", headerBackground: "#fbfdf8", headerText: "#1c2a1f" },
      pattern: "dots",
    }),
    style: {
      siteName: { font: "palatino", size: 30 },
      title: { font: "palatino", size: 38 },
      heading: { font: "palatino", size: 30 },
      subheading: { font: "palatino", size: 22 },
      body: { font: "georgia", size: 17 },
    },
    pages: [
      { title: "Home", slug: "home", blocks: [
        cover("Something lovely for everyone", "Visit our store for hand-picked gifts, flowers and local favourites.", "Plan your visit", "page:visit"),
        h("Popular right now"),
        cards(true, "**Seasonal bouquets**\n\nFrom $45", "**Gift hampers**\n\nFrom $60", "**Local makers**\n\nCandles, ceramics and more"),
        reviews(["Beautiful shop and such friendly service.", "Happy customer"], ["My go-to for last-minute gifts!", "Regular"]),
      ] },
      { title: "Products", slug: "products", blocks: [
        p("Show your main product ranges. Add a photo to each card."),
        cards(true, "**Flowers**\n\nFresh every morning.", "**Gifts**\n\nFor birthdays, thank-yous and just because.", "**Homewares**\n\nMade by local artists."),
      ] },
      { title: "About", slug: "about", blocks: [
        p("Tell customers who you are and why you opened the shop."),
      ] },
      { title: "Visit", slug: "visit", blocks: [
        h("Opening hours", 3),
        list("Monday–Friday: 9am – 5:30pm", "Saturday: 9am – 4pm", "Sunday: 10am – 2pm"),
        ...contact("Local delivery available — call to order."),
      ] },
    ],
  },
];

export const findTemplate = (id: unknown) => TEMPLATES.find((t) => t.id === id);

/** The template's pages with the site's name filled in, ready to save as blocks. */
export function templatePages(t: SiteTemplate, siteName: string): TemplatePage[] {
  const fill = (v: unknown): unknown =>
    typeof v === "string" ? v.replaceAll("{name}", siteName)
    : Array.isArray(v) ? v.map(fill)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
    : v;
  return t.pages.map((page) => fill(page) as TemplatePage);
}
