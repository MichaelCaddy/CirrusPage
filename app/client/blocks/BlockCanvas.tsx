import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isDark } from "../../shared/design";
import { carouselInterval, mediaUrl } from "../../shared/render";
import { FONT_SIZE, FONTS, fontParts, resolveStyle, type FontId, type FontSetting, type TextRole } from "../../shared/style";
import { CAROUSEL_LIMITS, FAQ_LIMITS, TABLE_LIMITS, TABLE_SPACING, tableSpacing, type TableSpacing, type BackgroundTint, type Block, type BlockType, type ContentAlign, type Page, type Site, type TableCell } from "../../shared/types";
import { api, errorMessage } from "../api";
import { displayName, MediaPicker } from "../views/MediaLibrary";

const BLOCK_TYPES: { type: BlockType; label: string; icon: string }[] = [
  { type: "cover", label: "Cover banner", icon: "▀" },
  { type: "paragraph", label: "Paragraph", icon: "¶" },
  { type: "heading", label: "Heading", icon: "H" },
  { type: "image", label: "Image", icon: "▨" },
  { type: "carousel", label: "Carousel", icon: "⇆" },
  { type: "list", label: "List", icon: "≡" },
  { type: "quote", label: "Quote", icon: "❝" },
  { type: "faq", label: "FAQ (expandable)", icon: "?" },
  { type: "button", label: "Button", icon: "▭" },
  { type: "table", label: "Table", icon: "▦" },
  { type: "divider", label: "Divider", icon: "―" },
];

type TableBlock = Extract<Block, { type: "table" }>;
type CarouselBlock = Extract<Block, { type: "carousel" }>;
type FaqBlock = Extract<Block, { type: "faq" }>;

/** Blocks whose content can sit left, centre or right. The divider and carousel fill the width. */
type AlignableBlock = Extract<Block, { type: "heading" | "paragraph" | "image" | "button" | "list" | "quote" | "table" | "faq" | "cover" }>;
const ALIGNABLE: BlockType[] = ["heading", "paragraph", "image", "button", "list", "quote", "table", "faq", "cover"];
const isAlignable = (b: Block): b is AlignableBlock => ALIGNABLE.includes(b.type);

/** The cover banner is centred unless set otherwise; every other block starts on the left. */
const alignOf = (b: AlignableBlock): ContentAlign => (b.type === "cover" ? b.align : b.align ?? "left");

/** Left isn't stored on ordinary blocks, so their saved form stays as it was before alignment existed. */
const withAlign = (b: AlignableBlock, align: ContentAlign): Block =>
  b.type === "cover" ? { ...b, align } : { ...b, align: align === "left" ? undefined : align };

const ALIGNMENTS: { value: ContentAlign; label: string }[] = [
  { value: "left", label: "Align left" },
  { value: "center", label: "Align centre" },
  { value: "right", label: "Align right" },
];

/** Four lines, alternately long and short, lined up like the alignment they stand for. */
function AlignIcon({ align }: { align: ContentAlign }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {[14, 9, 14, 9].map((w, i) => {
        const x = align === "left" ? 1 : align === "right" ? 15 - w : (16 - w) / 2;
        return <line key={i} x1={x} x2={x + w} y1={2.5 + i * 3.7} y2={2.5 + i * 3.7} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />;
      })}
    </svg>
  );
}

const emptyCell = (): TableCell => ({ src: "", alt: "", text: "" });
const emptyRow = (columns: number) => Array.from({ length: columns }, emptyCell);

const labelFor = (type: BlockType) => BLOCK_TYPES.find((b) => b.type === type)!.label;

function newBlock(type: BlockType): Block {
  const id = crypto.randomUUID();
  switch (type) {
    case "heading": return { id, type, text: "", level: 2 };
    case "paragraph": return { id, type, text: "" };
    case "image": return { id, type, src: "", alt: "" };
    case "carousel": return { id, type, slides: [], interval: CAROUSEL_LIMITS.defaultInterval };
    case "button": return { id, type, label: "", url: "" };
    case "list": return { id, type, ordered: false, items: [""] };
    case "quote": return { id, type, text: "", cite: "" };
    case "divider": return { id, type };
    case "faq": return { id, type, items: [{ question: "", answer: "" }] };
    case "table": return { id, type, columns: 2, borders: false, rows: [emptyRow(2)] };
    case "cover": return { id, type, heading: "", text: "", buttonLabel: "", buttonUrl: "", image: "", height: "medium", align: "center" };
  }
}

/** A textarea that grows with its content, so editing looks like the finished page. */
export function GrowingText({ inputRef, className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  inputRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? own;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value, ref]);
  return <textarea ref={ref} rows={1} className={`growing ${className ?? ""}`} {...props} />;
}

function Inserter({ onInsert, always }: { onInsert: (type: BlockType) => void; always?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`inserter ${always ? "always" : ""} ${open ? "open" : ""}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="insertbutton" aria-label="Add block" aria-expanded={open} title="Add block" onClick={() => setOpen(!open)}>+</button>
      {open && (
        <div className="insertmenu" role="menu">
          {BLOCK_TYPES.map((b) => (
            <button key={b.type} type="button" role="menuitem" onClick={() => { onInsert(b.type); setOpen(false); }}>
              <span aria-hidden="true">{b.icon}</span> {b.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface CanvasProps {
  site: Site;
  blocks: Block[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onChange: (blocks: Block[], groupKey?: string) => void;
}

export function BlockCanvas({ site, blocks, selectedId, onSelect, onChange }: CanvasProps) {
  function insert(at: number, type: BlockType) {
    const block = newBlock(type);
    onChange([...blocks.slice(0, at), block, ...blocks.slice(at)]);
    onSelect(block.id);
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }

  function duplicate(i: number) {
    const copy = { ...blocks[i], id: crypto.randomUUID() };
    onChange([...blocks.slice(0, i + 1), copy, ...blocks.slice(i + 1)]);
    onSelect(copy.id);
  }

  function remove(i: number) {
    onChange(blocks.filter((_, j) => j !== i));
    onSelect(null);
  }

  return (
    <div className="blocks">
      {blocks.length === 0 && <p className="muted canvasempty">This page is empty. Add your first block.</p>}
      {blocks.map((block, i) => (
        <div key={block.id}>
          {i > 0 && <Inserter onInsert={(t) => insert(i, t)} />}
          <BlockItem
            site={site}
            block={block}
            selected={block.id === selectedId}
            canMoveUp={i > 0}
            canMoveDown={i < blocks.length - 1}
            onSelect={() => onSelect(block.id)}
            onChange={(next) => onChange(blocks.map((b) => (b.id === next.id ? next : b)), `block:${next.id}`)}
            onMove={(dir) => move(i, dir)}
            onDuplicate={() => duplicate(i)}
            onRemove={() => remove(i)}
          />
        </div>
      ))}
      <Inserter always onInsert={(t) => insert(blocks.length, t)} />
    </div>
  );
}

interface ItemProps {
  site: Site;
  block: Block;
  selected: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onSelect: () => void;
  onChange: (block: Block) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

/** Wraps the selection in inline markers, which the renderer turns into bold, italic or links. */
function applyFormat(el: HTMLTextAreaElement, before: string, after: string, placeholder: string, onText: (text: string) => void) {
  const { selectionStart: start, selectionEnd: end, value } = el;
  const chosen = value.slice(start, end) || placeholder;
  onText(value.slice(0, start) + before + chosen + after + value.slice(end));
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + before.length, start + before.length + chosen.length);
  });
}

/**
 * Bold, italic, link and file-link buttons for a text box. They write the inline markers
 * ** * and [label](url) that the renderer turns into formatting and links.
 */
export function FormatButtons({ site, textRef, onText }: {
  site: Site;
  textRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  onText: (text: string) => void;
}) {
  const [pickingDocument, setPickingDocument] = useState(false);
  const format = (before: string, after: string, placeholder: string) => {
    if (textRef.current) applyFormat(textRef.current, before, after, placeholder, onText);
  };
  const addLink = () => {
    const url = prompt("Link address (https://…, mailto:… or tel:…)");
    if (url) format("[", `](${url.trim()})`, "link text");
  };
  // onMouseDown keeps the text selection that the button is about to format.
  const keepSelection = (e: React.MouseEvent) => e.preventDefault();
  return (
    <>
      <button type="button" title="Bold" aria-label="Bold" onMouseDown={keepSelection} onClick={() => format("**", "**", "bold text")}><b>B</b></button>
      <button type="button" title="Italic" aria-label="Italic" onMouseDown={keepSelection} onClick={() => format("*", "*", "italic text")}><i>I</i></button>
      <button type="button" title="Link" aria-label="Link" onMouseDown={keepSelection} onClick={addLink}>🔗</button>
      <button type="button" title="Link to a file" aria-label="Link to a file" onMouseDown={keepSelection} onClick={() => setPickingDocument(true)}>📄</button>
      {pickingDocument && (
        <MediaPicker
          site={site}
          kind="file"
          onClose={() => setPickingDocument(false)}
          onPick={(item) => {
            setPickingDocument(false);
            format("[", `](${item.url})`, displayName(item.file).replace(/\.\w+$/, "").replace(/-/g, " "));
          }}
        />
      )}
    </>
  );
}

function BlockItem({ site, block, selected, canMoveUp, canMoveDown, onSelect, onChange, onMove, onDuplicate, onRemove }: ItemProps) {
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const activeItem = useRef(0); // the list item the toolbar's formatting applies to

  const setText = (text: string) => {
    if (block.type === "paragraph" || block.type === "quote") onChange({ ...block, text });
    if (block.type === "list") {
      onChange({ ...block, items: block.items.map((item, i) => (i === activeItem.current ? text : item)) });
    }
    if (block.type === "table") {
      // activeItem holds the focused cell as row * columns + column.
      const r = Math.floor(activeItem.current / block.columns);
      const c = activeItem.current % block.columns;
      onChange(setCell(block, r, c, { text }));
    }
    if (block.type === "faq") {
      // activeItem holds the question whose answer has focus.
      onChange({ ...block, items: block.items.map((item, i) => (i === activeItem.current ? { ...item, answer: text } : item)) });
    }
  };

  const hasFormatting = ["paragraph", "list", "quote", "table", "faq"].includes(block.type);

  const align = isAlignable(block) ? alignOf(block) : null;
  // The cover banner positions its own content (see CoverBody).
  const alignClass = align && align !== "left" && block.type !== "cover" ? `al-${align}` : "";
  const custom = "font" in block && block.font ? fontParts(block.font) : null;
  const bg = block.type !== "cover" && block.background?.image ? block.background : null;
  const style: Record<string, string> = {};
  if (custom) Object.assign(style, { "--block-font": custom.family, "--block-size": custom.size });
  if (bg) style.backgroundImage = `url("${mediaUrl(bg.image, "")}")`;

  return (
    <div
      className={`block block-${block.type} ${alignClass} ${selected ? "selected" : ""} ${custom ? "customfont" : ""} ${bg ? `hasbg bg-${bg.tint}` : ""}`}
      style={custom || bg ? (style as React.CSSProperties) : undefined}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
      onFocus={onSelect}
    >
      {selected && (
        <div className="blocktoolbar" role="toolbar" aria-label={`${labelFor(block.type)} block`}>
          <span className="blockname">{labelFor(block.type)}</span>
          <button type="button" title="Move up" aria-label="Move up" disabled={!canMoveUp} onClick={() => onMove(-1)}>↑</button>
          <button type="button" title="Move down" aria-label="Move down" disabled={!canMoveDown} onClick={() => onMove(1)}>↓</button>
          {align && isAlignable(block) && (
            <>
              <span className="sep" />
              {ALIGNMENTS.map((a) => (
                <button key={a.value} type="button" title={a.label} aria-label={a.label} aria-pressed={align === a.value}
                  className={align === a.value ? "on" : ""} onClick={() => onChange(withAlign(block, a.value))}>
                  <AlignIcon align={a.value} />
                </button>
              ))}
            </>
          )}
          {hasFormatting && (
            <>
              <span className="sep" />
              <FormatButtons site={site} textRef={textRef} onText={setText} />
            </>
          )}
          <span className="sep" />
          <button type="button" title="Duplicate" aria-label="Duplicate block" onClick={onDuplicate}>⧉</button>
          <button type="button" title="Remove" aria-label="Remove block" onClick={onRemove}>✕</button>
        </div>
      )}
      <BlockBody site={site} block={block} textRef={textRef} activeItem={activeItem} onChange={onChange} setText={setText} />
    </div>
  );
}

function ListBody({ block, textRef, activeItem, onChange }: {
  block: Extract<Block, { type: "list" }>;
  textRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  activeItem: React.MutableRefObject<number>;
  onChange: (b: Block) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const focusNext = useRef<number | null>(null);

  useEffect(() => {
    if (focusNext.current === null) return;
    wrapper.current?.querySelectorAll("textarea")[focusNext.current]?.focus();
    focusNext.current = null;
  });

  const replaceItem = (i: number, replacement: string[], focus: number | null = null) => {
    focusNext.current = focus;
    onChange({ ...block, items: [...block.items.slice(0, i), ...replacement, ...block.items.slice(i + 1)] });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    const el = e.currentTarget;
    if (e.key === "Enter") {
      e.preventDefault();
      replaceItem(i, [el.value.slice(0, el.selectionStart), el.value.slice(el.selectionEnd)], i + 1);
    } else if (e.key === "Backspace" && !el.value && block.items.length > 1) {
      e.preventDefault();
      replaceItem(i, [], Math.max(0, i - 1));
    }
  };

  const Tag = block.ordered ? "ol" : "ul";
  return (
    <div ref={wrapper}>
      <Tag className="canvaslist">
        {block.items.map((item, i) => (
          <li key={i}>
            <GrowingText
              aria-label={`List item ${i + 1}`}
              placeholder="List item"
              value={item}
              onFocus={(e) => { textRef.current = e.currentTarget; activeItem.current = i; }}
              onKeyDown={(e) => onKeyDown(e, i)}
              // Pasting several lines creates one item per line.
              onChange={(e) => replaceItem(i, e.target.value.split("\n"))}
            />
          </li>
        ))}
      </Tag>
    </div>
  );
}

function BlockBody({ site, block, textRef, activeItem, onChange, setText }: {
  site: Site;
  block: Block;
  textRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  activeItem: React.MutableRefObject<number>;
  onChange: (b: Block) => void;
  setText: (text: string) => void;
}) {
  switch (block.type) {
    case "heading":
      return (
        <GrowingText
          className={`canvash${block.level}`}
          aria-label="Heading"
          placeholder="Heading"
          value={block.text}
          onChange={(e) => onChange({ ...block, text: e.target.value.replace(/\n/g, " ") })}
        />
      );
    case "paragraph":
      return (
        <GrowingText
          inputRef={textRef}
          aria-label="Paragraph"
          placeholder="Type your text here…"
          value={block.text}
          onChange={(e) => setText(e.target.value)}
        />
      );
    case "list":
      return <ListBody block={block} textRef={textRef} activeItem={activeItem} onChange={onChange} />;
    case "quote":
      return (
        <blockquote style={{ margin: 0 }}>
          <GrowingText inputRef={textRef} className="canvasquote" aria-label="Quote" placeholder="Add a quote" value={block.text} onChange={(e) => setText(e.target.value)} />
          <input className="canvascite" aria-label="Quote source" placeholder="Add a source (optional)" value={block.cite} onChange={(e) => onChange({ ...block, cite: e.target.value })} />
        </blockquote>
      );
    case "button":
      return (
        <input
          className="canvasbutton"
          aria-label="Button label"
          placeholder="Button text"
          value={block.label}
          size={Math.max(block.label.length, 11)}
          onChange={(e) => onChange({ ...block, label: e.target.value })}
        />
      );
    case "image":
      return (
        <ImageChooser
          site={site}
          src={block.src}
          alt={block.alt}
          hint="Upload a new image or choose one from your library."
          onSrc={(src) => onChange({ ...block, src })}
        />
      );
    case "table":
      return <TableBody site={site} block={block} textRef={textRef} activeItem={activeItem} onChange={onChange} />;
    case "carousel":
      return <CarouselBody site={site} block={block} onChange={onChange} />;
    case "faq":
      return <FaqBody block={block} textRef={textRef} activeItem={activeItem} onChange={onChange} />;
    case "cover":
      return <CoverBody site={site} block={block} onChange={onChange} />;
    case "divider":
      return <hr />;
  }
}

function CoverBody({ site, block, onChange }: {
  site: Site;
  block: Extract<Block, { type: "cover" }>;
  onChange: (b: Block) => void;
}) {
  const bg = block.image
    ? { backgroundImage: `linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.45)),url("${mediaUrl(block.image, "")}")` }
    : undefined;
  return (
    <div className={`canvascover cover-${block.height} ${block.align === "left" || block.align === "right" ? `cover-${block.align}` : ""}`} style={bg}>
      <div className="canvascoverinner">
        <GrowingText className="canvascoverheading" aria-label="Banner heading" placeholder="Big heading" value={block.heading}
          onChange={(e) => onChange({ ...block, heading: e.target.value.replace(/\n/g, " ") })} />
        <GrowingText aria-label="Banner text" placeholder="A sentence about what you offer" value={block.text}
          onChange={(e) => onChange({ ...block, text: e.target.value })} />
        <input className="canvascoverbutton" aria-label="Banner button text" placeholder="Button text (optional)" value={block.buttonLabel}
          size={Math.max(block.buttonLabel.length, 20)} onChange={(e) => onChange({ ...block, buttonLabel: e.target.value })} />
      </div>
    </div>
  );
}

/** Shows an image (or a placeholder) with buttons to upload one or pick from the media library. */
export function ImageChooser({ site, src, alt, hint, compact, onSrc }: {
  site: Site;
  src: string;
  alt: string;
  hint: string;
  compact?: boolean;
  onSrc: (src: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(file?: File) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onSrc(await api.uploadImage(file));
    } catch (err) {
      setError(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {src ? (
        <img className="canvasimage" src={mediaUrl(src, "")} alt={alt} />
      ) : !compact && (
        <div className="imageplaceholder">
          <strong>Image</strong>
          <span className="muted">{hint}</span>
        </div>
      )}
      <div className="imageactions">
        <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
          {busy ? "Uploading…" : compact && !src ? "Add image" : "Upload"}
        </button>
        <button type="button" onClick={() => setPicking(true)}>Media library</button>
        {compact && src && <button type="button" onClick={() => onSrc("")}>Remove image</button>}
        <input
          ref={fileInput}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => upload(e.target.files?.[0])}
        />
      </div>
      {error && <p role="alert" className="text-error">{error}</p>}
      {picking && (
        <MediaPicker
          site={site}
          onClose={() => setPicking(false)}
          onPick={(item) => { onSrc(item.src); setPicking(false); }}
        />
      )}
    </>
  );
}

/**
 * The carousel's pictures in order, each with its description and buttons to reorder or remove
 * it. Several images can be uploaded at once.
 */
function CarouselBody({ site, block, onChange }: { site: Site; block: CarouselBlock; onChange: (b: Block) => void }) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Uploads finish after later edits, so they add to the latest block rather than the one they started with.
  const latest = useRef(block);
  latest.current = block;

  const { slides } = block;
  const room = CAROUSEL_LIMITS.maxSlides - slides.length;
  const setSlides = (next: CarouselBlock["slides"]) => {
    latest.current = { ...latest.current, slides: next };
    onChange(latest.current);
  };

  const move = (i: number, dir: -1 | 1) => {
    const next = [...slides];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    setSlides(next);
  };

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    const skipped = files.length - room;
    try {
      for (const file of files.slice(0, Math.max(room, 0))) {
        const src = await api.uploadImage(file);
        setSlides([...latest.current.slides, { src, alt: "" }]);
      }
      if (skipped > 0) setError(`A carousel can hold ${CAROUSEL_LIMITS.maxSlides} images, so ${skipped} weren't added.`);
    } catch (err) {
      setError(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="canvascarousel">
      {slides.length === 0 ? (
        <div className="imageplaceholder">
          <strong>Carousel</strong>
          <span className="muted">Add two or more images. They slide past one after another on the published page.</span>
        </div>
      ) : (
        <ol className="carouselslides">
          {slides.map((slide, i) => (
            <li key={`${i}-${slide.src}`} className="carouselslide">
              <img className="canvasimage" src={mediaUrl(slide.src, "")} alt={slide.alt} />
              <input
                className="canvasalt"
                aria-label={`Slide ${i + 1} image description`}
                placeholder="Describe the image"
                maxLength={300}
                value={slide.alt}
                onChange={(e) => setSlides(slides.map((s, j) => (j === i ? { ...s, alt: e.target.value } : s)))}
              />
              <div className="slideactions">
                <button type="button" title="Move earlier" aria-label={`Move slide ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>←</button>
                <button type="button" title="Move later" aria-label={`Move slide ${i + 1} later`} disabled={i === slides.length - 1} onClick={() => move(i, 1)}>→</button>
                <button type="button" title="Remove" aria-label={`Remove slide ${i + 1}`} onClick={() => setSlides(slides.filter((_, j) => j !== i))}>✕</button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="imageactions">
        <button type="button" disabled={busy || room <= 0} onClick={() => fileInput.current?.click()}>
          {busy ? "Uploading…" : "Upload images"}
        </button>
        <button type="button" disabled={room <= 0} onClick={() => setPicking(true)}>Media library</button>
        <span className="muted">{slides.length} of {CAROUSEL_LIMITS.maxSlides}</span>
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => upload([...(e.target.files ?? [])])}
        />
      </div>
      {error && <p role="alert" className="text-error">{error}</p>}
      {picking && (
        <MediaPicker
          site={site}
          onClose={() => setPicking(false)}
          onPick={(item) => { setSlides([...slides, { src: item.src, alt: "" }]); setPicking(false); }}
        />
      )}
    </div>
  );
}

/**
 * Every question with its answer open, so both can be edited in place. On the published page
 * only the questions show until a visitor clicks one.
 */
function FaqBody({ block, textRef, activeItem, onChange }: {
  block: FaqBlock;
  textRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  activeItem: React.MutableRefObject<number>;
  onChange: (b: Block) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const focusQuestion = useRef<number | null>(null);

  useEffect(() => {
    if (focusQuestion.current === null) return;
    wrapper.current?.querySelectorAll<HTMLTextAreaElement>(".canvasfaqquestion")[focusQuestion.current]?.focus();
    focusQuestion.current = null;
  });

  const { items } = block;
  const setItems = (next: FaqBlock["items"]) => onChange({ ...block, items: next });
  const setItem = (i: number, changes: Partial<FaqBlock["items"][number]>) =>
    setItems(items.map((item, j) => (j === i ? { ...item, ...changes } : item)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    setItems(next);
  };
  const add = () => {
    focusQuestion.current = items.length;
    setItems([...items, { question: "", answer: "" }]);
  };

  return (
    <div className="canvasfaq" ref={wrapper}>
      {items.map((item, i) => (
        <div key={i} className="canvasfaqitem">
          <div className="canvasfaqhead">
            <GrowingText
              className="canvasfaqquestion"
              aria-label={`Question ${i + 1}`}
              placeholder="Question"
              maxLength={FAQ_LIMITS.maxQuestion}
              value={item.question}
              // The formatting buttons only apply to answers.
              onFocus={() => { textRef.current = null; }}
              onChange={(e) => setItem(i, { question: e.target.value.replace(/\n/g, " ") })}
            />
            <div className="faqactions">
              <button type="button" title="Move up" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" title="Move down" aria-label={`Move question ${i + 1} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>↓</button>
              {items.length > 1 && (
                <button type="button" title="Remove question" aria-label={`Remove question ${i + 1}`} onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>
              )}
            </div>
          </div>
          <GrowingText
            className="canvasfaqanswer"
            aria-label={`Answer ${i + 1}`}
            placeholder="Answer, shown when a visitor clicks the question"
            maxLength={FAQ_LIMITS.maxAnswer}
            value={item.answer}
            onFocus={(e) => { textRef.current = e.currentTarget; activeItem.current = i; }}
            onChange={(e) => setItem(i, { answer: e.target.value })}
          />
        </div>
      ))}
      <button type="button" className="textlink addrow" disabled={items.length >= FAQ_LIMITS.maxItems} onClick={add}>
        + Add question
      </button>
    </div>
  );
}

const setCell = (block: TableBlock, r: number, c: number, changes: Partial<TableCell>): TableBlock => ({
  ...block,
  rows: block.rows.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? { ...cell, ...changes } : cell)) : row)),
});

/** Changes the column count, keeping existing cells and padding or trimming each row. */
export const resizeTable = (block: TableBlock, columns: number): TableBlock => ({
  ...block,
  columns,
  rows: block.rows.map((row) => Array.from({ length: columns }, (_, i) => row[i] ?? emptyCell())),
});

function TableBody({ site, block, textRef, activeItem, onChange }: {
  site: Site;
  block: TableBlock;
  textRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  activeItem: React.MutableRefObject<number>;
  onChange: (b: Block) => void;
}) {
  const removeRow = (r: number) => onChange({ ...block, rows: block.rows.filter((_, i) => i !== r) });
  const gap = `${TABLE_SPACING[tableSpacing(block)].rem}rem`;
  const spaced = tableSpacing(block) !== "none";
  const rounded = block.corners === "rounded" ? `rounded ${spaced ? "spaced" : ""}` : "";

  return (
    <div className={`canvastable ${block.corners === "rounded" && !spaced ? "rounded" : ""}`}>
      {block.rows.map((row, r) => (
        <div key={r} className="canvasrow" style={{ marginBottom: gap }}>
          <div className={`canvascells ${block.borders ? "bordered" : ""} ${rounded}`} style={{ gridTemplateColumns: `repeat(${block.columns}, minmax(0, 1fr))`, gap }}>
            {row.map((cell, c) => (
              <div
                key={c}
                className={`canvascell ${cell.background ? "filled" : ""} ${cell.background && isDark(cell.background) ? "dark" : ""}`}
                style={cell.background ? { background: cell.background } : undefined}
              >
                <div className="cellcolor">
                  <label title="Cell colour">
                    <span className="visually-hidden">Row {r + 1} column {c + 1} colour</span>
                    <input type="color" value={cell.background ?? "#ffffff"} onChange={(e) => onChange(setCell(block, r, c, { background: e.target.value }))} />
                  </label>
                  {cell.background && (
                    <button type="button" title="Remove cell colour" aria-label={`Remove row ${r + 1} column ${c + 1} colour`}
                      onClick={() => onChange(setCell(block, r, c, { background: undefined }))}>✕</button>
                  )}
                </div>
                <ImageChooser
                  site={site}
                  src={cell.src}
                  alt={cell.alt}
                  hint=""
                  compact
                  onSrc={(src) => onChange(setCell(block, r, c, { src }))}
                />
                {cell.src && (
                  <input
                    className="canvasalt"
                    aria-label={`Row ${r + 1} column ${c + 1} image description`}
                    placeholder="Describe the image"
                    maxLength={300}
                    value={cell.alt}
                    onChange={(e) => onChange(setCell(block, r, c, { alt: e.target.value }))}
                  />
                )}
                <GrowingText
                  aria-label={`Row ${r + 1} column ${c + 1} text`}
                  placeholder="Type text…"
                  value={cell.text}
                  onFocus={(e) => { textRef.current = e.currentTarget; activeItem.current = r * block.columns + c; }}
                  onChange={(e) => onChange(setCell(block, r, c, { text: e.target.value }))}
                />
              </div>
            ))}
          </div>
          {block.rows.length > 1 && (
            <button type="button" className="rowremove" title="Remove row" aria-label={`Remove row ${r + 1}`} onClick={() => removeRow(r)}>✕</button>
          )}
        </div>
      ))}
      <button
        type="button"
        className="textlink addrow"
        disabled={block.rows.length >= TABLE_LIMITS.maxRows}
        onClick={() => onChange({ ...block, rows: [...block.rows, emptyRow(block.columns)] })}
      >
        + Add row
      </button>
    </div>
  );
}

type StyledBlock = Extract<Block, { font?: FontSetting }>;

const isStyled = (b: Block): b is StyledBlock => "text" in b || "items" in b || "label" in b || b.type === "table";

/** The part of the site style a block follows when it has no font of its own. */
const roleFor = (b: StyledBlock): TextRole => {
  switch (b.type) {
    case "heading": return b.level === 3 ? "subheading" : "heading";
    case "quote": return "quote";
    case "button": return "button";
    default: return "body";
  }
};

/**
 * Lets one block use its own font. Turning it on copies the site's current font and size, and
 * both are saved on the block, so later changes to the site style don't affect it.
 */
function BlockFont({ site, block, onChange }: { site: Site; block: StyledBlock; onChange: (b: Block) => void }) {
  const { font: inheritedFont, size: inheritedSize } = resolveStyle(site.style)[roleFor(block)];
  const inherited: FontSetting = { font: inheritedFont, size: inheritedSize };
  const font = block.font;
  const set = (changes: Partial<FontSetting>) => onChange({ ...block, font: { ...(font ?? inherited), ...changes } });

  return (
    <div className="stack blockfont">
      <label className="checkline">
        <input
          type="checkbox"
          checked={Boolean(font)}
          onChange={(e) => onChange({ ...block, font: e.target.checked ? { ...inherited } : undefined })}
        />
        Custom font
      </label>
      {font ? (
        <>
          <label>
            Font
            <select value={font.font} onChange={(e) => set({ font: e.target.value as FontId })}>
              {Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
            </select>
          </label>
          <label>
            Size (px)
            <input
              type="number"
              min={FONT_SIZE.min}
              max={FONT_SIZE.max}
              value={font.size}
              onChange={(e) => set({ size: Number(e.target.value) })}
            />
          </label>
          <small className="muted">This block keeps this font even if you change the site style.</small>
        </>
      ) : (
        <small className="muted">Uses the site style: {FONTS[inherited.font].label}, {inherited.size}px.</small>
      )}
    </div>
  );
}

const TINTS: Record<BackgroundTint, string> = {
  dark: "Darken (white text)",
  light: "Lighten",
  none: "None",
};

/** A picture behind any block except the cover banner, with a tint to keep its text readable. */
function BlockBackgroundSettings({ site, block, onChange }: {
  site: Site;
  block: Exclude<Block, { type: "cover" }>;
  onChange: (b: Block) => void;
}) {
  const bg = block.background;
  return (
    <div className="stack blockfont">
      <strong className="fieldlabel">Background picture</strong>
      <ImageChooser
        site={site}
        src={bg?.image ?? ""}
        alt=""
        hint=""
        compact
        onSrc={(image) => onChange({ ...block, background: image ? { image, tint: bg?.tint ?? "dark" } : undefined })}
      />
      {bg && (
        <label>
          Tint
          <select value={bg.tint} onChange={(e) => onChange({ ...block, background: { ...bg, tint: e.target.value as BackgroundTint } })}>
            {Object.entries(TINTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <small className="muted">A tint keeps text readable on busy pictures.</small>
        </label>
      )}
    </div>
  );
}

const isFileLink = (url: string) => /^\/media\/[\w-]+\.\w+$/.test(url);

/**
 * Chooses where a button goes: one of the site's pages (stored as "page:<slug>"), an uploaded
 * file (stored as its "/media/<file>" address), or any other address.
 */
function LinkPicker({ site, value, pages, onChange }: { site: Site; value: string; pages: Page[]; onChange: (url: string) => void }) {
  const live = pages.filter((p) => p.status !== "trash");
  const initial = isFileLink(value) ? "file" : value.startsWith("page:") || (!value && live.length > 0) ? "page" : "custom";
  const [mode, setMode] = useState<"page" | "file" | "custom">(initial);
  const [picking, setPicking] = useState(false);
  return (
    <>
      <label>
        Links to
        <select
          value={mode === "page" ? value : `#${mode}`}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "#file") { setMode("file"); setPicking(true); }
            else if (v === "#custom") { setMode("custom"); onChange(""); }
            else { setMode("page"); onChange(v); }
          }}
        >
          {mode === "page" && !value && <option value="">Choose a page…</option>}
          {live.map((p) => <option key={p.id} value={`page:${p.slug}`}>{p.title}{p.status === "draft" ? " (draft)" : ""}</option>)}
          <option value="#file">A file (PDF, Word, zip…)…</option>
          <option value="#custom">Phone, email or other address…</option>
        </select>
      </label>
      {mode === "file" && (
        <div className="docchoice">
          {isFileLink(value)
            ? <span>{displayName(value.slice("/media/".length))}</span>
            : <span className="muted">No file chosen yet.</span>}
          <button type="button" onClick={() => setPicking(true)}>{isFileLink(value) ? "Change file" : "Choose file"}</button>
        </div>
      )}
      {mode === "custom" && (
        <label>
          Address
          <input value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} placeholder="https://… or tel:… or mailto:…" />
          <small className="muted">For tap-to-call use tel: then the number, e.g. tel:0400000000.</small>
        </label>
      )}
      {picking && (
        <MediaPicker
          site={site}
          kind="file"
          onClose={() => setPicking(false)}
          onPick={(item) => { onChange(item.url); setPicking(false); }}
        />
      )}
    </>
  );
}

/** The time each slide stays up. Typing is kept as is and only tidied to the limits on leaving the field. */
function CarouselSettings({ block, onChange }: { block: CarouselBlock; onChange: (b: Block) => void }) {
  const [draft, setDraft] = useState(String(block.interval));
  useEffect(() => setDraft(String(block.interval)), [block.interval]);
  const commit = () => {
    const interval = carouselInterval(draft);
    setDraft(String(interval));
    if (interval !== block.interval) onChange({ ...block, interval });
  };
  return (
    <>
      <label>
        Seconds per slide
        <input
          type="number"
          min={CAROUSEL_LIMITS.minInterval}
          max={CAROUSEL_LIMITS.maxInterval}
          step={0.5}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value !== "" && n >= CAROUSEL_LIMITS.minInterval && n <= CAROUSEL_LIMITS.maxInterval) {
              onChange({ ...block, interval: carouselInterval(n) });
            }
          }}
          onBlur={commit}
        />
        <small className="muted">
          How long each image shows before sliding to the next, from {CAROUSEL_LIMITS.minInterval} to {CAROUSEL_LIMITS.maxInterval} seconds.
        </small>
      </label>
      <small className="muted">
        Images are cropped to a 16:9 frame. The carousel pauses while a visitor's pointer is over it, and stays on the
        first image for visitors who have asked their device to reduce motion.
      </small>
    </>
  );
}

/** The inspector's "Block" tab: options that don't belong on the canvas itself. */
export function BlockSettings({ site, block, pages, onChange }: { site: Site; block: Block; pages: Page[]; onChange: (b: Block) => void }) {
  return (
    <div className="stack pad">
      <strong>{labelFor(block.type)}</strong>
      {block.type === "heading" && (
        <label>
          Size
          <select value={block.level} onChange={(e) => onChange({ ...block, level: e.target.value === "3" ? 3 : 2 })}>
            <option value={2}>Large</option>
            <option value={3}>Small</option>
          </select>
        </label>
      )}
      {block.type === "image" && (
        <>
          <label>
            Alternative text
            <textarea rows={3} value={block.alt} maxLength={300} onChange={(e) => onChange({ ...block, alt: e.target.value })} />
            <small className="muted">Describe the image for people who can't see it.</small>
          </label>
          <label>
            Image address
            <input value={block.src} maxLength={500} onChange={(e) => onChange({ ...block, src: e.target.value })} placeholder="https://…" />
          </label>
        </>
      )}
      {block.type === "carousel" && <CarouselSettings block={block} onChange={onChange} />}
      {block.type === "button" && <LinkPicker site={site} value={block.url} pages={pages} onChange={(url) => onChange({ ...block, url })} />}
      {block.type === "cover" && (
        <>
          <div className="stack">
            <strong className="fieldlabel">Background picture</strong>
            <ImageChooser site={site} src={block.image} alt="" hint="" compact onSrc={(image) => onChange({ ...block, image })} />
            <small className="muted">Without a picture the banner uses your accent colour.</small>
          </div>
          <label>
            Height
            <select value={block.height} onChange={(e) => onChange({ ...block, height: e.target.value as typeof block.height })}>
              <option value="small">Short</option>
              <option value="medium">Medium</option>
              <option value="large">Tall (most of the screen)</option>
            </select>
          </label>
          <small className="muted">Use the alignment buttons above the banner to place its text left, centre or right.</small>
          {block.buttonLabel
            ? <LinkPicker site={site} value={block.buttonUrl} pages={pages} onChange={(buttonUrl) => onChange({ ...block, buttonUrl })} />
            : <small className="muted">Type button text on the banner to add a button.</small>}
        </>
      )}
      {block.type === "list" && (
        <label>
          Style
          <select value={block.ordered ? "ol" : "ul"} onChange={(e) => onChange({ ...block, ordered: e.target.value === "ol" })}>
            <option value="ul">Bullets</option>
            <option value="ol">Numbered</option>
          </select>
        </label>
      )}
      {block.type === "table" && (
        <>
          <label>
            Columns
            <select value={block.columns} onChange={(e) => onChange(resizeTable(block, Number(e.target.value)))}>
              {Array.from({ length: TABLE_LIMITS.maxColumns }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <small className="muted">Fewer columns removes the content of the columns on the right.</small>
          </label>
          <label className="checkline">
            <input
              type="checkbox"
              checked={block.borders}
              // Keeps the spacing shown, which otherwise follows the borders for tables that never chose one.
              onChange={(e) => onChange({ ...block, borders: e.target.checked, spacing: tableSpacing(block) })}
            />
            Show borders
          </label>
          <label>
            Corners
            <select value={block.corners ?? "square"} onChange={(e) => onChange({ ...block, corners: e.target.value === "rounded" ? "rounded" : undefined })}>
              <option value="square">Square</option>
              <option value="rounded">Rounded</option>
            </select>
          </label>
          <label>
            Space between cells
            <select value={tableSpacing(block)} onChange={(e) => onChange({ ...block, spacing: e.target.value as TableSpacing })}>
              {Object.entries(TABLE_SPACING).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
            </select>
          </label>
          <small className="muted">
            Cells sit side by side on wider screens and stack on phones. Each cell can hold an image, text or both, and
            have its own colour: use the colour square at the top of the cell. Text turns white on dark colours.
          </small>
        </>
      )}
      {block.type === "faq" && (
        <small className="muted">
          Visitors see the questions and click one to show its answer. Leave a blank line in an answer to start a new paragraph.
        </small>
      )}
      {(block.type === "paragraph" || block.type === "quote" || block.type === "list" || block.type === "table" || block.type === "faq") && (
        <small className="muted">Select text and use the toolbar for bold, italic and links.</small>
      )}
      {block.type === "divider" && <small className="muted">A horizontal line between sections.</small>}
      {isStyled(block) && <BlockFont site={site} block={block} onChange={onChange} />}
      {block.type !== "cover" && <BlockBackgroundSettings site={site} block={block} onChange={onChange} />}
    </div>
  );
}
