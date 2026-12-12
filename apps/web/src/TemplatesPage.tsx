import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ClipboardPaste, CloudSun, Copy, FileDown, FileUp, MapPinHouse, Pencil } from "lucide-react";
import Frame from "./Frame";
import OverlayLayer from "./OverlayLayer";
import { loadLibrary, overlayFrameChoice, saveLibrary } from "./library";
import { readPortalRecord, savePortalRecord, syncPortalSettings } from "./portal-settings";
import { loadPill, pillVars, syncPill } from "./pill";
import {
  BUILTINS,
  OVERLAY_EXAMPLE,
  addDays,
  loadValues,
  overlayMarkup,
  sampleValues,
  withTilesTone,
  type OverlayValues,
  type TilesTone,
} from "./overlay";
import "./templates-page.css";

const CUSTOM_KEY = "wally-overlay-templates";
const TONE_KEY = "wally-tiles-tone";
const MAX_TEMPLATE = 200_000;
const PLACEHOLDER = "templates/no-template.svg";
const LOADING_SRC = "week/no-image.svg";
const DEFAULT_SRC = "templates/default-template.jpg";

type CustomTemplate = { id: string; name: string; description: string; html: string };
type Draft = { index: number; name: string; description: string; html: string };

const NAME_HINT = "My Template";
const NOTE_HINT = "Create your own";

function blankSlot(index: number): CustomTemplate {
  return { id: `custom-blank-${index + 1}`, name: "", description: "", html: "" };
}

function isFilled(item: { name: string; description: string; html: string }) {
  return Boolean(item.name.trim() || item.description.trim() || item.html.trim());
}

function wallyFileName(name: string) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "template"}.wally`;
}

function parseWally(text: string) {
  try {
    const data = JSON.parse(text) as { name?: unknown; description?: unknown; overlay?: unknown; html?: unknown };
    const overlay = typeof data.overlay === "string" ? data.overlay : typeof data.html === "string" ? data.html : "";
    if (overlay || "overlay" in data || "html" in data) {
      return {
        html: overlay,
        name: typeof data.name === "string" ? data.name : undefined,
        description: typeof data.description === "string" ? data.description : undefined,
      };
    }
  } catch {
    // A .wally file can also be the overlay markup on its own.
  }
  return { html: text, name: undefined, description: undefined };
}

const RIBBON = `<style>
  .ribbon { position: absolute; top: 0; bottom: 0; left: 0; width: 240px; display: flex; flex-direction: column; justify-content: flex-end; padding: 56px 40px; background: rgba(27,36,42,.55); color: #fff; }
  .day { margin: 0; font-family: Palatino, "Palatino Linotype", Georgia, serif; font-size: 168px; line-height: .8; }
  .meta { margin: 16px 0 0; letter-spacing: .16em; text-transform: uppercase; font-family: system-ui, sans-serif; font-size: 28px; }
</style>
<div class="ribbon"><p class="day">{{day}}</p><p class="meta">{{month.short}}</p></div>`;

const STAMP = `<style>
  .stamp { position: absolute; right: 72px; bottom: 80px; width: 380px; height: 380px; display: grid; place-items: center; border: 10px solid #fff; border-radius: 50%; color: #fff; text-align: center; text-shadow: 0 8px 22px rgba(0,0,0,.35); }
  .stamp p { margin: 0; }
  .w { letter-spacing: .18em; text-transform: uppercase; font-family: system-ui, sans-serif; font-size: 32px; }
  .n { font-family: Palatino, "Palatino Linotype", Georgia, serif; font-size: 150px; line-height: .85; }
</style>
<div class="stamp"><div><p class="w">{{weekday.short}}</p><p class="n">{{day}}</p></div></div>`;

const SEED: CustomTemplate[] = [
  { id: "custom-ribbon", name: "Ribbon", description: "A dark band along the left edge.", html: RIBBON },
  { id: "custom-stamp", name: "Stamp", description: "A round mark in the corner.", html: STAMP },
  blankSlot(2),
  blankSlot(3),
  blankSlot(4),
];

function legacyBlank(record: Partial<CustomTemplate>) {
  const html = typeof record.html === "string" ? record.html.trim() : "";
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const description = typeof record.description === "string" ? record.description.trim() : "";
  return !html && (name === "" || name === NAME_HINT) && (description === "" || description === NOTE_HINT);
}

function absoluteSrc(src: string) {
  if (src.startsWith("/") || src.startsWith("http") || src.startsWith("data:")) return src;
  return `/${src}`;
}

function readCustoms(): CustomTemplate[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_KEY) || "") as unknown;
    if (!Array.isArray(parsed) || parsed.length !== SEED.length) return SEED;
    return parsed.map((item, index) => {
      if (!item || typeof item !== "object") return blankSlot(index);
      const record = item as Partial<CustomTemplate>;
      if (typeof record.id !== "string" || typeof record.html !== "string") return blankSlot(index);
      return {
        id: record.id,
        name: legacyBlank(record) ? "" : typeof record.name === "string" ? record.name : "",
        description: legacyBlank(record) ? "" : typeof record.description === "string" ? record.description : "",
        html: record.html,
      };
    });
  } catch {
    return SEED;
  }
}

function Mini({ src, overlay }: { src: string; overlay: string }) {
  return (
    <span className="tile">
      <img src={src} alt="" />
      <span className="tile-overlay">
        <OverlayLayer markup={overlay} />
      </span>
    </span>
  );
}

export default function TemplatesPage() {
  const [previewDate, setPreviewDate] = useState(() => addDays(new Date(), 1));
  const [values, setValues] = useState<OverlayValues>(() => sampleValues(addDays(new Date(), 1)));
  const [weatherLive, setWeatherLive] = useState(true);
  const [image, setImage] = useState(LOADING_SRC);
  const [target, setTarget] = useState<string | null>(null);
  const frameFallback = useRef(DEFAULT_SRC);
  const [overlayOn, setOverlayOn] = useState(true);
  const [selected, setSelected] = useState("margin");
  const [tone, setTone] = useState<TilesTone>("day");
  const [customs, setCustoms] = useState<CustomTemplate[]>(() => readCustoms());
  const templatesReady = useRef(false);
  const hadLocalTemplates = useRef(localStorage.getItem(CUSTOM_KEY) !== null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftError, setDraftError] = useState("");
  const [showPreview, setShowPreview] = useState(true);
  const [pill, setPill] = useState(loadPill);
  const [overlayReady, setOverlayReady] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const uploadIndex = useRef(0);

  useEffect(() => {
    let cancel = false;
    void loadValues(previewDate).then((result) => {
      if (cancel) return;
      setValues(result.values);
      setWeatherLive(result.live);
    });
    return () => {
      cancel = true;
    };
  }, [previewDate]);

  useEffect(() => {
    let cancel = false;
    const choose = () => {
      void loadLibrary()
        .then((library) => {
          if (cancel) return;
          const choice = overlayFrameChoice(library);
          setPreviewDate(choice.date);
          const thumb = choice.src ? absoluteSrc(choice.src) : DEFAULT_SRC;
          frameFallback.current = thumb;
          setTarget(choice.preview ? absoluteSrc(choice.preview) : thumb);
        })
        .catch(() => {
          if (!cancel) setTarget(DEFAULT_SRC);
        });
    };
    choose();
    const onFocus = () => {
      void syncPill().then((next) => {
        if (!cancel) setPill(next);
      });
      choose();
    };
    void syncPill().then((next) => {
      if (!cancel) setPill(next);
    });
    window.addEventListener("focus", onFocus);
    return () => {
      cancel = true;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    if (!target) return;
    let cancel = false;
    setImage(LOADING_SRC);
    const picture = new Image();
    picture.onload = () => {
      if (!cancel) setImage(target);
    };
    picture.onerror = () => {
      if (cancel) return;
      if (target !== frameFallback.current) setTarget(frameFallback.current);
      else if (target !== DEFAULT_SRC) setTarget(DEFAULT_SRC);
      else setImage(LOADING_SRC);
    };
    picture.src = target;
    return () => {
      cancel = true;
    };
  }, [target]);

  useEffect(() => {
    let cancel = false;
    void fetch("/api/overlay-templates", { credentials: "include", cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()) as { stored?: boolean; templates?: CustomTemplate[] }) : null))
      .then(async (body) => {
        if (cancel) return;
        if (body?.stored && Array.isArray(body.templates) && body.templates.length === SEED.length) {
          templatesReady.current = true;
          setCustoms(body.templates);
          return;
        }
        if (hadLocalTemplates.current) {
          await fetch("/api/overlay-templates", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ templates: readCustoms() }),
          }).catch(() => undefined);
        }
        if (!cancel) templatesReady.current = true;
      })
      .catch(() => {
        if (!cancel) templatesReady.current = true;
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!templatesReady.current) return;
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs));
    void fetch("/api/overlay-templates", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templates: customs }),
    }).catch(() => undefined);
  }, [customs]);

  const draftIndex = draft?.index ?? -1;
  useEffect(() => {
    if (draftIndex < 0) return;
    nameRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [draftIndex]);

  const chosen = customs.find((item) => item.id === selected) ?? BUILTINS.find((item) => item.id === selected) ?? BUILTINS[0];
  const tilesHtml = useMemo(() => withTilesTone(BUILTINS.find((item) => item.id === "tiles")?.html ?? "", tone), [tone]);

  useEffect(() => {
    let cancel = false;
    void syncPortalSettings()
      .then(() => loadLibrary())
      .then((library) => {
        if (cancel) return;
        setOverlayOn(library.overlay.enabled);
        const storedId = library.overlay.templateId;
        const listed = BUILTINS.some((item) => item.id === storedId) || customs.some((item) => item.id === storedId);
        if (storedId) setSelected(listed ? storedId : "tiles");
        const savedNight = storedId === "tiles" && library.overlay.html.includes('class="tiles is-night"');
        const remembered = localStorage.getItem(TONE_KEY) === "night";
        setTone(library.overlay.templateId === "tiles" ? (savedNight ? "night" : "day") : remembered ? "night" : "day");
        setOverlayReady(true);
      })
      .catch(() => {
        if (!cancel) setOverlayReady(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!overlayReady || chosen.id !== selected) return;
    let cancel = false;
    const html = chosen.id === "tiles" ? tilesHtml : chosen.html;
    const overlay = { enabled: overlayOn, templateId: chosen.id, html };
    void loadLibrary()
      .then((library) => {
        if (cancel) return;
        if (library.overlay.enabled === overlay.enabled && library.overlay.templateId === overlay.templateId && library.overlay.html === overlay.html) return;
        return saveLibrary({ ...library, overlay });
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [overlayReady, overlayOn, selected, chosen.id, chosen.html, tilesHtml]);
  const documents = useMemo(() => {
    return Object.fromEntries([...BUILTINS, ...customs].map((item) => [item.id, overlayMarkup(item.id === "tiles" ? tilesHtml : item.html, values)]));
  }, [customs, values, tilesHtml]);
  const draftPreview = draft ? overlayMarkup(draft.html, values) : "";

  function openEditor(index: number) {
    const item = customs[index];
    if (!item) return;
    setDraftError("");
    setDraft({ index, name: item.name, description: item.description, html: item.html });
  }

  function downloadTemplate(item: CustomTemplate) {
    const body = `${JSON.stringify({ name: item.name, description: item.description, overlay: item.html }, null, 2)}\n`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    link.download = wallyFileName(item.name);
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function uploadTemplate(index: number) {
    uploadIndex.current = index;
    if (uploadRef.current) uploadRef.current.value = "";
    uploadRef.current?.click();
  }

  async function onUpload(file: File) {
    const text = await file.text();
    if (text.length > MAX_TEMPLATE) {
      setDraftError("Keep the overlay under 200 KB.");
      return;
    }
    const parsed = parseWally(text);
    const index = uploadIndex.current;
    setCustoms((current) =>
      current.map((item, slot) => {
        if (slot !== index) return item;
        return {
          ...item,
          name: parsed.name?.trim() || item.name,
          description: parsed.description?.trim() || item.description,
          html: parsed.html,
        };
      }),
    );
  }

  async function copyCode() {
    if (!draft) return;
    const node = codeRef.current;
    const start = node?.selectionStart ?? 0;
    const end = node?.selectionEnd ?? 0;
    let ok = false;
    try {
      await navigator.clipboard.writeText(draft.html);
      ok = true;
    } catch {
      const helper = document.createElement("textarea");
      helper.value = draft.html;
      helper.style.position = "fixed";
      helper.style.top = "0";
      helper.style.left = "0";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.focus();
      helper.select();
      ok = document.execCommand("copy");
      helper.remove();
    }
    node?.focus();
    node?.setSelectionRange(start, end);
    setDraftError(ok ? "" : "Could not copy.");
  }

  async function pasteCode() {
    const node = codeRef.current;
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = "";
    }
    if (!text && node) {
      node.focus();
      const before = node.value;
      const pasted = document.execCommand("paste");
      if (pasted && node.value !== before) {
        setDraft((current) => (current ? { ...current, html: node.value } : current));
        setDraftError("");
        return;
      }
      setDraftError("Press Ctrl+V to paste. This address blocks the paste button.");
      return;
    }
    setDraft((current) => (current ? { ...current, html: text } : current));
    setDraftError("");
    requestAnimationFrame(() => {
      const area = codeRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(text.length, text.length);
    });
  }

  function saveDraft() {
    if (!draft) return;
    if (draft.html.length > MAX_TEMPLATE) {
      setDraftError("Keep the overlay under 200 KB.");
      return;
    }
    setCustoms((current) =>
      current.map((item, index) => {
        if (index !== draft.index || !item) return item;
        return {
          ...item,
          name: draft.name.trim(),
          description: draft.description.trim(),
          html: draft.html,
        };
      }),
    );
    setDraft(null);
  }

  return (
    <div className="templates-page" style={pillVars(pill)}>
      <main className="templates-main">
        <section className="hero">
          <div className="intro">
            <h1>Overlays</h1>
            <p>Turn optional overlays on and Wally fills it for the day and lays it over the image before the frame fetches it.</p>
            <div className="overlay-switch" role="radiogroup" aria-label="Overlay">
              <button type="button" className={overlayOn ? "is-on" : undefined} onClick={() => setOverlayOn(true)}>
                Overlay on
              </button>
              <button type="button" className={overlayOn ? undefined : "is-on"} onClick={() => setOverlayOn(false)}>
                Off
              </button>
            </div>
            <ul className="facts">
              <li>
                <MapPinHouse size={16} strokeWidth={1.75} aria-hidden="true" />
                {[values.city, values.region, values.country].filter(Boolean).join(", ")}
              </li>
              <li>
                <CloudSun size={16} strokeWidth={1.75} aria-hidden="true" />
                {weatherLive ? "Open-Meteo" : "Sample forecast"}
              </li>
              <li>
                <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
                Calendar linked
              </li>
            </ul>
          </div>
          <figure className="frame-shot">
            <Frame
              src={image}
              fallback={frameFallback.current}
              alt="Next image"
              overlay={
                overlayOn ? (
                  <span className="overlay">
                    <OverlayLayer markup={documents[chosen.id]} />
                  </span>
                ) : null
              }
            />
          </figure>
        </section>

        <section>
          <h2>Built-in</h2>
          <p className="section-copy">Choose a curated overlay.</p>
          <div className="picks">
            {BUILTINS.map((item) => (
              <div key={item.id} className={selected === item.id ? "pick is-on" : "pick"}>
                <button type="button" className="pick-select" onClick={() => setSelected(item.id)}>
                  <Mini src={image} overlay={documents[item.id]} />
                  <strong>{item.name}</strong>
                  <span>{item.note}</span>
                </button>
                {item.id === "tiles" ? (
                  <div className="overlay-switch tone-switch" role="radiogroup" aria-label="Tiles">
                    {(["day", "night"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={tone === mode}
                        className={tone === mode ? "is-on" : undefined}
                        onClick={() => {
                          localStorage.setItem(TONE_KEY, mode);
                          setTone(mode);
                          setSelected("tiles");
                          void savePortalRecord({ ...readPortalRecord(), tilesTone: mode });
                        }}
                      >
                        {mode === "day" ? "Day" : "Night"}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2>Your templates</h2>
          <p className="section-copy">Create your own overlay.</p>
          <div className="customs">
            {customs.map((item, index) => {
              const ready = isFilled(item);
              return (
                <div key={item.id} className={selected === item.id ? "custom is-on" : "custom"}>
                  <div className="tile shot">
                    <button type="button" className="tile-hit" onClick={() => setSelected(item.id)}>
                      <img src={ready ? image : PLACEHOLDER} alt="" />
                      {ready ? (
                        <span className="tile-overlay">
                          <OverlayLayer markup={documents[item.id]} />
                        </span>
                      ) : null}
                    </button>
                    <div className="acts">
                      <button type="button" aria-label={`Edit ${item.name}`} onClick={() => openEditor(index)}>
                        <Pencil size={16} strokeWidth={1.75} />
                      </button>
                      {ready ? (
                        <button type="button" aria-label={`Download ${item.name}`} onClick={() => downloadTemplate(item)}>
                          <FileDown size={16} strokeWidth={1.75} />
                        </button>
                      ) : (
                        <button type="button" aria-label={`Upload ${item.name}`} onClick={() => uploadTemplate(index)}>
                          <FileUp size={16} strokeWidth={1.75} />
                        </button>
                      )}
                    </div>
                  </div>
                  <strong>{item.name.trim() || NAME_HINT}</strong>
                  <span>{item.description.trim() || NOTE_HINT}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="guide">
          <h2>Overlay HTML</h2>
          <p>
            A template is one HTML file for a 1200×1600 page, the same size as the photograph. Divs, backgrounds, and the rest of CSS are available, so a panel can be clear, tinted, or solid. Whatever you leave empty stays transparent and the photograph shows through. Wally replaces the tokens below when it builds the day’s image. JavaScript, event handlers, and imported stylesheets are removed. Download and upload use a .wally file with the name, the description, and the overlay.
          </p>
          <table className="tokens">
            <tbody>
              {[
                ["{{weekday}} {{weekday.short}}", "Sunday, Sun"],
                ["{{day}} {{month}} {{month.short}} {{year}}", "2, November, Nov, 2026"],
                ["{{city}} {{region}} {{country}}", [values.city, values.region, values.country].filter(Boolean).join(", ") || "The location from Settings"],
                ["{{temp}} {{condition}} {{rain}} {{high}} {{low}}", "That day’s forecast"],
                ["{{forecast.1.weekday}} {{forecast.1.temp}} {{forecast.1.rain}} {{forecast.1.condition}}", "The next day. Use .2 and .3 for the two after it."],
                ["{{event.1.time}} {{event.1.title}}", "The first appointment. .2 and .3 are the next two. {{event.time}} {{event.title}} is the first."],
              ].map(([token, meaning]) => (
                <tr key={token}>
                  <th>
                    <code>{token}</code>
                  </th>
                  <td>{meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <pre>{OVERLAY_EXAMPLE}</pre>
        </section>
      </main>
      {draft ? (
        <div className="editor-back" role="presentation" onMouseDown={() => setDraft(null)}>
          <form
            className={showPreview ? "editor is-wide" : "editor"}
            role="dialog"
            aria-labelledby="overlay-editor-title"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              saveDraft();
            }}
          >
            <div className="editor-main">
              <div className="editor-title">
                <h2 id="overlay-editor-title">Edit overlay</h2>
                <button type="button" className={showPreview ? "preview-toggle is-on" : "preview-toggle"} aria-pressed={showPreview} onClick={() => setShowPreview((on) => !on)}>
                  Preview
                </button>
              </div>
              <div className="editor-fields">
                <label>
                  Name
                  <input ref={nameRef} value={draft.name} placeholder={NAME_HINT} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                </label>
                <label>
                  Description
                  <input value={draft.description} placeholder={NOTE_HINT} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
                </label>
              </div>
              <div className="code-box">
                <div className="code-head">
                  <span>Overlay HTML</span>
                  <div>
                    <button type="button" aria-label="Copy" onClick={() => void copyCode()}>
                      <Copy size={15} strokeWidth={1.75} />
                    </button>
                    <button type="button" aria-label="Paste" onClick={() => void pasteCode()}>
                      <ClipboardPaste size={15} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
                <textarea ref={codeRef} value={draft.html} spellCheck={false} onChange={(event) => setDraft({ ...draft, html: event.target.value })} />
              </div>
              {draftError ? <p className="error">{draftError}</p> : null}
              <div className="editor-actions">
                <button type="button" className="editor-cancel" onClick={() => setDraft(null)}>
                  Cancel
                </button>
                <button type="submit" className="editor-save">
                  Save
                </button>
              </div>
            </div>
            {showPreview ? (
              <aside className="editor-preview" aria-label="Live preview">
                <Mini src={isFilled(draft) ? image : PLACEHOLDER} overlay={draft.html.trim() ? draftPreview : ""} />
              </aside>
            ) : null}
          </form>
        </div>
      ) : null}
      <input
        ref={uploadRef}
        type="file"
        accept=".wally,application/json,text/plain,text/html"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void onUpload(file);
        }}
      />
    </div>
  );
}
