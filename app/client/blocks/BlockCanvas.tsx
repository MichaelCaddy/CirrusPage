import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { mediaUrl } from "../../shared/render";
import type { Block, BlockType, SiteWithBase } from "../../shared/types";
import { api, errorMessage } from "../api";
import { MediaPicker } from "../views/MediaLibrary";

const BLOCK_TYPES: { type: BlockType; label: string; icon: string }[] = [
  { type: "paragraph", label: "Paragraph", icon: "¶" },
  { type: "heading", label: "Heading", icon: "H" },
  { type: "image", label: "Image", icon: "▨" },
  { type: "list", label: "List", icon: "≡" },
  { type: "quote", label: "Quote", icon: "❝" },
  { type: "button", label: "Button", icon: "▭" },
  { type: "divider", label: "Divider", icon: "―" },
];

const labelFor = (type: BlockType) => BLOCK_TYPES.find((b) => b.type === type)!.label;

function newBlock(type: BlockType): Block {
  const id = crypto.randomUUID();
  switch (type) {
    case "heading": return { id, type, text: "", level: 2 };
    case "paragraph": return { id, type, text: "" };
    case "image": return { id, type, src: "", alt: "" };
    case "button": return { id, type, label: "", url: "" };
    case "list": return { id, type, ordered: false, items: [""] };
    case "quote": return { id, type, text: "", cite: "" };
    case "divider": return { id, type };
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
  site: SiteWithBase;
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
  site: SiteWithBase;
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

function BlockItem({ site, block, selected, canMoveUp, canMoveDown, onSelect, onChange, onMove, onDuplicate, onRemove }: ItemProps) {
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const activeItem = useRef(0); // the list item the toolbar's formatting applies to

  const setText = (text: string) => {
    if (block.type === "paragraph" || block.type === "quote") onChange({ ...block, text });
    if (block.type === "list") {
      onChange({ ...block, items: block.items.map((item, i) => (i === activeItem.current ? text : item)) });
    }
  };

  const format = (before: string, after: string, placeholder: string) => {
    if (textRef.current) applyFormat(textRef.current, before, after, placeholder, setText);
  };

  const addLink = () => {
    const url = prompt("Link address (https://…)");
    if (url) format("[", `](${url.trim()})`, "link text");
  };

  const hasFormatting = block.type === "paragraph" || block.type === "list" || block.type === "quote";

  return (
    <div
      className={`block block-${block.type} ${selected ? "selected" : ""}`}
      onClick={(e) => { e.stopPropagation(); onSelect(); }}
      onFocus={onSelect}
    >
      {selected && (
        <div className="blocktoolbar" role="toolbar" aria-label={`${labelFor(block.type)} block`}>
          <span className="blockname">{labelFor(block.type)}</span>
          <button type="button" title="Move up" aria-label="Move up" disabled={!canMoveUp} onClick={() => onMove(-1)}>↑</button>
          <button type="button" title="Move down" aria-label="Move down" disabled={!canMoveDown} onClick={() => onMove(1)}>↓</button>
          {hasFormatting && (
            <>
              <span className="sep" />
              {/* onMouseDown keeps the text selection that the button is about to format. */}
              <button type="button" title="Bold" aria-label="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => format("**", "**", "bold text")}><b>B</b></button>
              <button type="button" title="Italic" aria-label="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => format("*", "*", "italic text")}><i>I</i></button>
              <button type="button" title="Link" aria-label="Link" onMouseDown={(e) => e.preventDefault()} onClick={addLink}>🔗</button>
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
  site: SiteWithBase;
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
      return <ImageBody site={site} block={block} onChange={onChange} />;
    case "divider":
      return <hr />;
  }
}

function ImageBody({ site, block, onChange }: {
  site: SiteWithBase;
  block: Extract<Block, { type: "image" }>;
  onChange: (b: Block) => void;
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
      onChange({ ...block, src: await api.uploadImage(site.id, file) });
    } catch (err) {
      setError(errorMessage(err, "Upload failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {block.src ? (
        <img className="canvasimage" src={mediaUrl(block.src, site.publicBase)} alt={block.alt} />
      ) : (
        <div className="imageplaceholder">
          <strong>Image</strong>
          <span className="muted">Upload a new image or choose one from your library.</span>
        </div>
      )}
      <div className="imageactions">
        <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? "Uploading…" : "Upload"}</button>
        <button type="button" onClick={() => setPicking(true)}>Media library</button>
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
          onPick={(item) => { onChange({ ...block, src: item.src }); setPicking(false); }}
        />
      )}
    </>
  );
}

/** The inspector's "Block" tab: options that don't belong on the canvas itself. */
export function BlockSettings({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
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
      {block.type === "button" && (
        <label>
          Link
          <input value={block.url} maxLength={500} onChange={(e) => onChange({ ...block, url: e.target.value })} placeholder="https://…" />
        </label>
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
      {(block.type === "paragraph" || block.type === "quote" || block.type === "list") && (
        <small className="muted">Select text and use the toolbar for bold, italic and links.</small>
      )}
      {block.type === "divider" && <small className="muted">A horizontal line between sections.</small>}
    </div>
  );
}
