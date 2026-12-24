import { ArchiveArrowUp, CalendarArrowDown, CalendarArrowUp, Captions, CaptionsOff, ChevronDown, ChevronRight, Download, Palette, SquarePen, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { DEFAULT_OVERLAY, deletePictureFiles, isCustomStyle, loadLibrary, overlayActive, saveLibrary, uploadOriginal, type ImageStyle, type OverlaySetup, type Picture } from "./library";
import { loadPill, syncPill } from "./pill";
import StyleEditor from "./StyleEditor";
import "./images-page.css";

const now = new Date();
const TODAY = iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
const FIRST_YEAR = now.getFullYear();
const LAST_YEAR = FIRST_YEAR + 1;
const FIRST_MONTH = `${FIRST_YEAR}-${pad(now.getMonth() + 1)}-01`;
const LAST_DAY = `${LAST_YEAR}-12-31`;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function iso(year: number, month: number, day: number) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parse(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

function shift(value: string, days: number) {
  const { year, month, day } = parse(value);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return iso(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

function inRange(value: string) {
  return value >= `${FIRST_YEAR}-01-01` && value <= LAST_DAY;
}

function sameMap(left: Record<string, string>, right: Record<string, string>) {
  const rightKeys = Object.keys(right);
  return Object.keys(left).length === rightKeys.length && rightKeys.every((key) => left[key] === right[key]);
}

function sameIds(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function monthCells(year: number, month: number) {
  const first = new Date(year, month - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(year, month - 1, 1 - lead);
  const last = new Date(year, month, 0).getDate();
  const cells: { iso: string; day: number; outside: boolean }[] = [];
  let seenEnd = false;
  for (let i = 0; i < 42; i += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    if (date.getMonth() === month - 1 && date.getDate() === last) seenEnd = true;
    cells.push({ iso: iso(date.getFullYear(), date.getMonth() + 1, date.getDate()), day: date.getDate(), outside: date.getMonth() !== month - 1 });
    if (seenEnd && date.getDay() === 0) break;
  }
  return cells;
}

function weekNumber(value: string) {
  const { year, month, day } = parse(value);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const start = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - start.getTime()) / 86400000 + 1) / 7);
}

type Act = { label: string; icon: ReactNode; onClick: () => void };

function thumbSig(picture: Picture) {
  const style = picture.style;
  if (!style) return "cover";
  return JSON.stringify({
    scale: style.scale,
    zoom: style.zoom,
    panX: style.panX,
    panY: style.panY,
    rotation: style.rotation,
    mirror: style.mirror,
    background: style.background,
  });
}

function shownSrc(picture: Picture, version?: number) {
  const base = picture.src.split("?")[0];
  if (!version || !base.startsWith("/thumbs/")) return picture.src;
  return `${base}?v=${version}`;
}

export default function ImagesPage() {
  const [ready, setReady] = useState(false);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  const [usedIds, setUsedIds] = useState<string[]>([]);
  const [overlayOff, setOverlayOff] = useState<string[]>([]);
  const [overlayOn, setOverlayOn] = useState<string[]>([]);
  const [hint, setHint] = useState<{ text: string; x: number; y: number } | null>(null);
  const [thumbVersion, setThumbVersion] = useState<Record<string, number>>({});
  const styleSig = useRef(new Map<string, string>());
  const [overlay, setOverlay] = useState<OverlaySetup>(DEFAULT_OVERLAY);
  const [weekHold, setWeekHold] = useState<Record<string, string>>({});
  const [trashed, setTrashed] = useState<string[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [zoom, setZoom] = useState<"month" | "year">("month");
  const [cursor, setCursor] = useState({ year: FIRST_YEAR, month: now.getMonth() + 1 });
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [assemble, setAssemble] = useState<{ exists: boolean; busy: boolean; error: string } | null>(null);
  const assembleBusy = useRef(false);
  const [pill, setPill] = useState(loadPill);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!assemble || assemble.busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAssemble(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assemble]);

  useEffect(() => {
    let cancel = false;
    void loadLibrary()
      .then((library) => {
        if (cancel) return;
        setPictures(library.pictures);
        setAssigned(library.assigned);
        setUsedIds(library.usedIds);
        setOverlayOff(library.overlayOff);
        setOverlayOn(library.overlayOn);
        setOverlay(library.overlay);
        setWeekHold(library.weekHold);
        setTrashed(library.trashed);
        setOrder(library.order);
        styleSig.current = new Map(library.pictures.map((picture) => [picture.id, thumbSig(picture)]));
        setReady(true);
      })
      .catch(() => {
        if (!cancel) setReady(false);
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const changed = pictures.filter((picture) => styleSig.current.get(picture.id) !== thumbSig(picture)).map((picture) => picture.id);
    void saveLibrary({ pictures, assigned, usedIds, trashed, order, overlayOff, overlayOn, overlay, weekHold }).then((saved) => {
      if (!saved) return;
      setAssigned((current) => (sameMap(current, saved.assigned) ? current : saved.assigned));
      setUsedIds((current) => (sameIds(current, saved.usedIds) ? current : saved.usedIds));
      setWeekHold((current) => (sameMap(current, saved.weekHold) ? current : saved.weekHold));
      for (const picture of pictures) styleSig.current.set(picture.id, thumbSig(picture));
      const savedPictures = saved.pictures;
      if (savedPictures) {
        setPictures((current) => {
          let changedPicture = false;
          const nextPictures = current.map((picture) => {
            const next = savedPictures.find((item) => item.id === picture.id);
            if (!next) return picture;
            const src = next.src.split("?")[0];
            if (src === picture.src.split("?")[0] && next.raw === picture.raw) return picture;
            changedPicture = true;
            return { ...picture, src, raw: next.raw };
          });
          return changedPicture ? nextPictures : current;
        });
      }
      if (changed.length === 0) return;
      const version = Date.now();
      setThumbVersion((current) => {
        const next = { ...current };
        for (const id of changed) next[id] = version;
        return next;
      });
    });
  }, [ready, pictures, assigned, usedIds, trashed, order, overlayOff, overlayOn, overlay, weekHold]);

  const byId = useMemo(() => Object.fromEntries(pictures.map((picture) => [picture.id, picture])), [pictures]);

  function dateOf(id: string) {
    return Object.entries(assigned).find(([, value]) => value === id)?.[0];
  }

  const unassigned = order.filter((id) => byId[id] && !dateOf(id) && !usedIds.includes(id) && !trashed.includes(id));
  const used = order.filter((id) => byId[id] && usedIds.includes(id) && !dateOf(id) && !trashed.includes(id));
  const trash = order.filter((id) => byId[id] && trashed.includes(id));

  function place(id: string, date: string) {
    if (!inRange(date) || date < TODAY) return;
    const current = assigned;
    const next = { ...current };
    let from: string | undefined;
    for (const key of Object.keys(next)) {
      if (next[key] === id) {
        from = key;
        delete next[key];
      }
    }
    const occupant = next[date];
    next[date] = id;
    if (occupant && occupant !== id && from) next[from] = occupant;
    setAssigned(next);
    if (next[TODAY] && next[TODAY] !== current[TODAY]) void openAssemblePrompt();
  }

  async function openAssemblePrompt() {
    if (assembleBusy.current) return;
    let exists = false;
    try {
      const response = await fetch("/api/assemble", { credentials: "include", cache: "no-store" });
      const data = response.ok ? ((await response.json()) as { date?: string; exists?: boolean }) : null;
      if (data?.date === TODAY) exists = Boolean(data.exists);
      else {
        const head = await fetch(`/assembled/${TODAY}.jpg`, { method: "HEAD", cache: "no-store" });
        exists = head.ok;
      }
    } catch {
      exists = false;
    }
    if (assembleBusy.current) return;
    setAssemble({ exists, busy: false, error: "" });
  }

  async function confirmAssemble() {
    if (assembleBusy.current) return;
    assembleBusy.current = true;
    setAssemble((current) => (current ? { ...current, busy: true, error: "" } : current));
    try {
      await saveLibrary({ pictures, assigned, usedIds, trashed, order, overlayOff, overlayOn, overlay, weekHold });
      const response = await fetch("/api/assemble", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error("assemble");
      setAssemble(null);
    } catch {
      setAssemble((current) => (current ? { ...current, busy: false, error: "Could not assemble today's frame." } : current));
    } finally {
      assembleBusy.current = false;
    }
  }

  function forgetOverlay(ids: string[]) {
    const drop = (id: string) => !ids.includes(id);
    setOverlayOff((current) => current.filter(drop));
    setOverlayOn((current) => current.filter(drop));
  }

  function unassign(id: string) {
    forgetOverlay([id]);
    setAssigned((current) => {
      const next = { ...current };
      for (const key of Object.keys(next)) if (next[key] === id) delete next[key];
      return next;
    });
  }

  function assignFrom(date: string, ids: string[]) {
    if (!inRange(date) || date < TODAY || ids.length === 0) return;
    const current = assigned;
    const next = { ...current };
    for (const id of ids) {
      for (const key of Object.keys(next)) if (next[key] === id) delete next[key];
    }
    next[date] = ids[0];
    let slot = shift(date, 1);
    for (const id of ids.slice(1)) {
      while (slot <= LAST_DAY && next[slot]) slot = shift(slot, 1);
      if (slot > LAST_DAY) break;
      next[slot] = id;
      slot = shift(slot, 1);
    }
    setAssigned(next);
    setSelected([]);
    if (next[TODAY] && next[TODAY] !== current[TODAY]) void openAssemblePrompt();
  }

  function autoAssign(ids: string[]) {
    setAssigned((current) => {
      const open: string[] = [];
      let date = shift(TODAY, 1);
      while (date <= LAST_DAY && open.length < ids.length) {
        if (!current[date]) open.push(date);
        date = shift(date, 1);
      }
      const next = { ...current };
      ids.forEach((id, index) => {
        const slot = open[index];
        if (!slot) return;
        for (const key of Object.keys(next)) if (next[key] === id) delete next[key];
        next[slot] = id;
      });
      return next;
    });
    setSelected([]);
  }

  function moveToTrash(ids: string[]) {
    forgetOverlay(ids);
    setTrashed((current) => [...new Set([...current, ...ids])]);
    setAssigned((current) => {
      const next = { ...current };
      for (const key of Object.keys(next)) if (ids.includes(next[key])) delete next[key];
      return next;
    });
    setSelected((current) => current.filter((id) => !ids.includes(id)));
  }

  function restore(ids: string[]) {
    setTrashed((current) => current.filter((id) => !ids.includes(id)));
    setSelected((current) => current.filter((id) => !ids.includes(id)));
  }

  function destroy(ids: string[]) {
    forgetOverlay(ids);
    for (const id of ids) void deletePictureFiles(id);
    setPictures((current) => current.filter((picture) => !ids.includes(picture.id)));
    setOrder((current) => current.filter((id) => !ids.includes(id)));
    setAssigned((current) => {
      const next = { ...current };
      for (const key of Object.keys(next)) if (ids.includes(next[key])) delete next[key];
      return next;
    });
    setUsedIds((current) => current.filter((id) => !ids.includes(id)));
    setTrashed((current) => current.filter((id) => !ids.includes(id)));
    setSelected((current) => current.filter((id) => !ids.includes(id)));
  }

  function toggleOverlay(id: string) {
    const shown = overlayActive(overlay, overlayOn, overlayOff, id);
    const next = !shown;
    if (next === overlay.enabled) {
      setOverlayOn((current) => current.filter((item) => item !== id));
      setOverlayOff((current) => current.filter((item) => item !== id));
      return;
    }
    if (next) {
      setOverlayOn((current) => (current.includes(id) ? current : [...current, id]));
      setOverlayOff((current) => current.filter((item) => item !== id));
      return;
    }
    setOverlayOff((current) => (current.includes(id) ? current : [...current, id]));
    setOverlayOn((current) => current.filter((item) => item !== id));
  }

  function saveStyle(id: string, style: ImageStyle | null) {
    setPictures((current) => current.map((picture) => {
      if (picture.id !== id) return picture;
      if (!style) {
        if (!picture.style) return picture;
        const next = { ...picture };
        delete next.style;
        return next;
      }
      return { ...picture, style };
    }));
    setEditing(null);
  }

  function clearStyle(id: string) {
    setPictures((current) => current.map((picture) => {
      if (picture.id !== id || !picture.style) return picture;
      const next = { ...picture };
      delete next.style;
      return next;
    }));
  }

  function editAct(id: string): Act {
    return { label: "Edit style", icon: <SquarePen size={16} strokeWidth={1.75} />, onClick: () => setEditing(id) };
  }

  function unassignUnlocked() {
    forgetOverlay(Object.values(assigned));
    setAssigned({});
  }

  async function addFiles(files: FileList | File[]) {
    const images = [...files].filter((file) => file.type.startsWith("image/"));
    const made: Picture[] = [];
    for (const file of images) {
      const id = `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const stored = await uploadOriginal(id, file, file.type);
      made.push({ id, src: stored.src, raw: stored.raw, name: file.name });
    }
    setPictures((current) => [...current, ...made]);
    setOrder((current) => [...current, ...made.map((picture) => picture.id)]);
  }

  function onDropDay(event: DragEvent, date: string) {
    event.preventDefault();
    const id = event.dataTransfer.getData("text/plain");
    setOver(null);
    if (id) place(id, date);
  }

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function affected(id: string) {
    return selected.length > 1 && selected.includes(id) ? selected : [id];
  }

  function boxActions(pool: string[], kind: "live" | "trash" = "live") {
    const chosen = selected.filter((id) => pool.includes(id));
    const any = chosen.length > 0;
    const select = {
      label: any ? "Deselect all" : "Select all",
      onClick: () => setSelected((current) => (any ? current.filter((id) => !pool.includes(id)) : [...new Set([...current, ...pool])])),
      disabled: pool.length === 0,
    };
    if (kind === "trash") {
      return [
        select,
        { label: chosen.length > 1 ? "Restore selected" : "Restore", onClick: () => restore(chosen), disabled: chosen.length === 0 },
        { label: chosen.length > 1 ? "Delete selected" : "Delete", onClick: () => destroy(chosen), disabled: chosen.length === 0 },
      ];
    }
    return [
      select,
      { label: "Auto assign", onClick: () => autoAssign(chosen.length ? chosen : pool), disabled: pool.length === 0 },
      { label: chosen.length > 1 ? "Delete selected" : "Delete", icon: "trash" as const, onClick: () => moveToTrash(chosen), disabled: chosen.length === 0 },
    ];
  }

  const monthName = new Date(cursor.year, cursor.month - 1, 1).toLocaleString("en", { month: "long" });
  const cells = monthCells(cursor.year, cursor.month);

  function stepMonth(delta: number) {
    const date = new Date(cursor.year, cursor.month - 1 + delta, 1);
    const next = iso(date.getFullYear(), date.getMonth() + 1, 1);
    if (next < FIRST_MONTH || next > `${LAST_YEAR}-12-01`) return;
    setCursor({ year: date.getFullYear(), month: date.getMonth() + 1 });
  }

  useEffect(() => {
    let cancel = false;
    const pull = () => {
      void syncPill().then((next) => {
        if (!cancel) setPill(next);
      });
    };
    pull();
    window.addEventListener("focus", pull);
    return () => {
      cancel = true;
      window.removeEventListener("focus", pull);
    };
  }, []);

  useEffect(() => {
    const show = (event: PointerEvent) => {
      const text = (event.target as Element | null)?.closest("[data-hint]")?.getAttribute("data-hint");
      if (!text) {
        setHint(null);
        return;
      }
      setHint({ text, x: event.clientX, y: event.clientY });
    };
    document.addEventListener("pointermove", show);
    return () => document.removeEventListener("pointermove", show);
  }, []);

  if (!ready) {
    return (
      <div className="images-page">
        <div className="images-body" />
      </div>
    );
  }

  return (
    <div
      className="images-page"
      style={{
        ["--pill-alpha" as string]: pill.alpha / 100,
        ["--pill-blur" as string]: `${pill.blur}px`,
        ["--pill-sat" as string]: pill.saturation / 100,
        ["--icon-alpha" as string]: pill.icon / 100,
        ["--icon-hover" as string]: pill.iconHover / 100,
      }}
    >
      <div className="images-body">
        <section>
          <div className="section-head">
            <h1>Calendar</h1>
            <div className="zoom-switch" role="radiogroup" aria-label="Calendar zoom">
              <button type="button" className={zoom === "month" ? "is-on" : undefined} onClick={() => setZoom("month")}>
                Month
              </button>
              <button type="button" className={zoom === "year" ? "is-on" : undefined} onClick={() => setZoom("year")}>
                Year
              </button>
            </div>
            <div className="cal-tools">
              {zoom === "month" ? (
                <button type="button" className={cursor.year === FIRST_YEAR && cursor.month === now.getMonth() + 1 ? undefined : "is-accent"} onClick={() => setCursor({ year: FIRST_YEAR, month: now.getMonth() + 1 })}>
                  Today
                </button>
              ) : null}
              <button type="button" onClick={unassignUnlocked}>
                Clear
              </button>
              <div className="pager">
                <button type="button" onClick={() => (zoom === "month" ? stepMonth(-1) : setCursor({ ...cursor, year: Math.max(FIRST_YEAR, cursor.year - 1) }))} aria-label="Previous" disabled={zoom === "month" ? cursor.year === FIRST_YEAR && cursor.month === now.getMonth() + 1 : cursor.year === FIRST_YEAR}>
                  ‹
                </button>
                <strong>{zoom === "month" ? `${monthName} ${cursor.year}` : cursor.year}</strong>
                <button type="button" onClick={() => (zoom === "month" ? stepMonth(1) : setCursor({ ...cursor, year: Math.min(LAST_YEAR, cursor.year + 1) }))} aria-label="Next">
                  ›
                </button>
              </div>
            </div>
          </div>
          {zoom === "month" ? (
            <div className="month">
              <div className="month-head">
                <span>Wk</span>
                {WEEKDAYS.map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>
              {Array.from({ length: cells.length / 7 }, (_, week) => (
                <div className="month-row" key={cells[week * 7].iso}>
                  <span className="wk">{weekNumber(cells[week * 7].iso)}</span>
                  {cells.slice(week * 7, week * 7 + 7).map((cell) => {
                    const picture = cell.iso >= TODAY ? byId[assigned[cell.iso]] : undefined;
                    return (
                      <div
                        key={cell.iso}
                        className={`day${cell.outside ? " is-out" : ""}${cell.iso === TODAY ? " is-today" : ""}${over === cell.iso ? " is-over" : ""}${cell.iso < TODAY ? " is-past" : ""}`}
                        onDragOver={(event) => {
                          if (cell.iso < TODAY || !inRange(cell.iso)) return;
                          event.preventDefault();
                          setOver(cell.iso);
                        }}
                        onDragLeave={() => setOver(null)}
                        onDrop={(event) => onDropDay(event, cell.iso)}
                        onClick={(event) => {
                          if ((event.target as HTMLElement).closest(".assigned")) return;
                          if (selected.length === 1 && !assigned[cell.iso]) {
                            place(selected[0], cell.iso);
                            setSelected([]);
                          }
                          else if (selected.length > 1) assignFrom(cell.iso, selected);
                        }}
                      >
                        <span>{cell.day}</span>
                        {picture ? (
                          <Shot
                            className="assigned"
                            src={shownSrc(picture, thumbVersion[picture.id])}
                            alt=""
                            styled={isCustomStyle(picture.style)}
                            overlayShown={overlayActive(overlay, overlayOn, overlayOff, picture.id)}
                            onToggleOverlay={() => affected(picture.id).forEach(toggleOverlay)}
                            onClearStyle={() => clearStyle(picture.id)}
                            onEdit={() => setEditing(picture.id)}
                            draggable
                            onDragStart={(event) => {
                              event.stopPropagation();
                              event.dataTransfer.setData("text/plain", picture.id);
                              event.dataTransfer.effectAllowed = "move";
                            }}
                            acts={[
                              { label: "Remove from calendar", icon: <CalendarArrowDown size={16} strokeWidth={1.75} />, onClick: () => affected(picture.id).forEach(unassign) },
                              editAct(picture.id),
                            ]}
                          />
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="year">
              {Array.from({ length: 12 }, (_, index) => {
                const month = index + 1;
                const days = monthCells(cursor.year, month);
                const pastMonth = iso(cursor.year, month, 1) < FIRST_MONTH;
                return (
                  <button key={month} type="button" className={pastMonth ? "mini is-past" : "mini"} disabled={pastMonth} onClick={() => { setCursor({ year: cursor.year, month }); setZoom("month"); }}>
                    <strong>{new Date(cursor.year, index, 1).toLocaleString("en", { month: "short" })}</strong>
                    <div>
                      {days.map((cell) => (
                        <i key={cell.iso} className={[cell.outside ? "out" : "", cell.iso < TODAY ? "past" : "", assigned[cell.iso] ? "has" : "", cell.iso === TODAY ? "today" : ""].filter(Boolean).join(" ") || undefined} title={cell.iso === TODAY ? "Today" : undefined} />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <Tray
          boxed
          title="New"
          pictures={unassigned.map((id) => byId[id])}
          selected={selected}
          onToggle={toggle}
          onDragStart={(event, id) => event.dataTransfer.setData("text/plain", id)}
          onReorder={(from, to) => {
            setOrder((current) => {
              const next = current.filter((id) => id !== from);
              const index = next.indexOf(to);
              next.splice(index < 0 ? next.length : index, 0, from);
              return next;
            });
          }}
          actions={boxActions(unassigned)}
          onQuickAssign={(id) => autoAssign(affected(id))}
          onQuickTrash={(id) => moveToTrash(affected(id))}
          onEdit={(id) => setEditing(id)}
          onClearStyle={clearStyle}
          thumbVersion={thumbVersion}
          upload
          onFiles={(files) => void addFiles(files)}
          inputRef={inputRef}
        />

        <Tray
          boxed
          title="Used"
          pictures={used.map((id) => byId[id])}
          selected={selected}
          onToggle={toggle}
          onDragStart={(event, id) => event.dataTransfer.setData("text/plain", id)}
          onQuickAssign={(id) => autoAssign(affected(id))}
          onQuickTrash={(id) => moveToTrash(affected(id))}
          onEdit={(id) => setEditing(id)}
          onClearStyle={clearStyle}
          thumbVersion={thumbVersion}
          actions={boxActions(used)}
        />

        {trash.length > 0 ? (
          <section className={trashOpen ? "panel trash-panel is-open" : "panel trash-panel"}>
            <div className="section-head">
              <button type="button" className="fold" aria-expanded={trashOpen} aria-label="Trash" onClick={() => setTrashOpen((open) => !open)}>
                <Trash2 size={18} strokeWidth={1.75} />
                {trashOpen ? <ChevronDown size={18} strokeWidth={1.75} /> : <ChevronRight size={18} strokeWidth={1.75} />}
              </button>
              {trashOpen ? (
                <div className="actions">
                  {boxActions(trash, "trash").map((action) => (
                    <button key={action.label} type="button" disabled={action.disabled} onClick={action.onClick}>
                      {action.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            {trashOpen ? (
              <ul className="thumbs">
                {trash.map((id) => (
                  <li key={id} className="thumb-wrap">
                    <Shot
                      src={shownSrc(byId[id], thumbVersion[id])}
                      alt={byId[id].name}
                      selected={selected.includes(id)}
                      styled={isCustomStyle(byId[id].style)}
                      onClearStyle={() => clearStyle(id)}
                      onEdit={() => setEditing(id)}
                      onOpen={() => toggle(id)}
                      acts={[
                        { label: "Restore", icon: <ArchiveArrowUp size={16} strokeWidth={1.75} />, onClick: () => restore(affected(id)) },
                        editAct(id),
                        { label: "Delete permanently", icon: <Trash2 size={16} strokeWidth={1.75} />, onClick: () => destroy(affected(id)) },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
      </div>
      {editing && byId[editing] ? (
        <StyleEditor
          picture={{ ...byId[editing], src: byId[editing].raw || byId[editing].src }}
          onClose={() => setEditing(null)}
          onSave={(style) => saveStyle(editing, style)}
          onClear={() => clearStyle(editing)}
        />
      ) : null}
      {assemble ? (
        <div
          className="assemble-back"
          role="presentation"
          onClick={() => {
            if (!assemble.busy) setAssemble(null);
          }}
        >
          <div className="assemble-card" role="dialog" aria-modal="true" aria-labelledby="assemble-title" onClick={(event) => event.stopPropagation()}>
            <p id="assemble-title">{assemble.busy ? "Building today's frame…" : assemble.exists ? "Replace today's assembled image?" : "Assemble today's frame?"}</p>
            {assemble.error ? <p className="assemble-error">{assemble.error}</p> : null}
            <div className="assemble-actions">
              <button type="button" className="quiet" disabled={assemble.busy} onClick={() => setAssemble(null)}>Cancel</button>
              <button type="button" className="go" disabled={assemble.busy} onClick={() => void confirmAssemble()}>{assemble.exists ? "Replace" : "Assemble"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {hint ? (
        <div className="pointer-hint" style={{ left: hint.x, top: hint.y }}>
          {hint.text}
        </div>
      ) : null}
    </div>
  );
}

function Mark({
  label,
  on,
  className,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  className: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={["corner", className, on ? "is-on is-sticky" : ""].filter(Boolean).join(" ")}
      data-hint={label}
      aria-label={label}
      aria-pressed={on}
      draggable={false}
      onClick={(event) => { event.stopPropagation(); onClick(); }}
    >
      {children}
    </button>
  );
}

function drawIcon(context: CanvasRenderingContext2D, svg: SVGSVGElement, x: number, y: number, width: number, height: number) {
  const box = svg.viewBox.baseVal;
  const sourceWidth = box.width || 24;
  const sourceHeight = box.height || 24;
  context.save();
  context.translate(x, y);
  context.scale(width / sourceWidth, height / sourceHeight);
  context.strokeStyle = "#fff";
  context.lineWidth = Number(svg.getAttribute("stroke-width") || 2);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.shadowColor = "rgba(0, 0, 0, 0.45)";
  context.shadowBlur = 1;
  context.shadowOffsetY = 1;
  svg.querySelectorAll("path").forEach((node) => {
    const path = node.getAttribute("d");
    if (path) context.stroke(new Path2D(path));
  });
  svg.querySelectorAll("rect").forEach((node) => {
    const radius = Number(node.getAttribute("rx") || 0);
    context.beginPath();
    context.roundRect(
      Number(node.getAttribute("x") || 0),
      Number(node.getAttribute("y") || 0),
      Number(node.getAttribute("width") || 0),
      Number(node.getAttribute("height") || 0),
      radius,
    );
    context.stroke();
  });
  context.restore();
}

function dragGhost(host: HTMLElement) {
  const image = host.querySelector("img");
  if (!image) return null;
  const display = image.getBoundingClientRect();
  const width = Math.max(1, Math.round(display.width));
  const height = Math.max(1, Math.round(display.height));
  const ratio = Math.max(2, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.position = "fixed";
  canvas.style.left = "-10000px";
  canvas.style.top = "0";
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.style.pointerEvents = "none";
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.scale(ratio, ratio);
  context.beginPath();
  context.roundRect(0, 0, width, height, 6);
  context.clip();
  context.drawImage(image, 0, 0, width, height);
  host.querySelectorAll(".corner").forEach((node) => {
    if (Number(getComputedStyle(node).opacity) === 0) return;
    const svg = node.querySelector("svg");
    if (!svg) return;
    const box = node.getBoundingClientRect();
    drawIcon(context, svg, box.left - display.left, box.top - display.top, box.width, box.height);
  });
  document.body.appendChild(canvas);
  return { ghost: canvas, width, height, x: 0, y: 0 };
}

function Shot({
  className,
  src,
  alt,
  selected,
  styled,
  overlayShown,
  onToggleOverlay,
  onClearStyle,
  onEdit,
  draggable,
  onOpen,
  onDragStart,
  onDragOver,
  onDrop,
  acts,
}: {
  className?: string;
  src: string;
  alt: string;
  selected?: boolean;
  styled?: boolean;
  overlayShown?: boolean;
  onToggleOverlay?: () => void;
  onClearStyle?: () => void;
  onEdit?: () => void;
  draggable?: boolean;
  onOpen?: () => void;
  onDragStart?: (event: DragEvent) => void;
  onDragOver?: (event: DragEvent) => void;
  onDrop?: (event: DragEvent) => void;
  acts?: Act[];
}) {
  return (
    <div
      className={["shot", className, selected ? "is-selected" : "", draggable ? "is-draggable" : ""].filter(Boolean).join(" ")}
      draggable={draggable}
      onClick={onOpen}
      onDragStart={(event) => {
        if ((event.target as HTMLElement).closest("button")) {
          event.preventDefault();
          return;
        }
        if (event.dataTransfer) {
          const ghost = dragGhost(event.currentTarget);
          if (ghost) {
            const image = event.currentTarget.querySelector("img");
            const box = image?.getBoundingClientRect();
            const offsetX = box ? event.clientX - box.left : ghost.width / 2;
            const offsetY = box ? event.clientY - box.top : ghost.height / 2;
            event.dataTransfer.setDragImage(ghost.ghost, offsetX, offsetY);
            event.currentTarget.addEventListener("dragend", () => ghost.ghost.remove(), { once: true });
          }
        }
        onDragStart?.(event);
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <img src={src} alt={alt} draggable={false} />
      {onToggleOverlay ? (
        <Mark label="Toggle Overlay" on={Boolean(overlayShown)} className="left" onClick={onToggleOverlay}>
          {overlayShown ? <Captions size={16} strokeWidth={1.75} /> : <CaptionsOff size={16} strokeWidth={1.75} />}
        </Mark>
      ) : null}
      {styled && onClearStyle ? (
        <Mark label="Remove Profile" on className="right" onClick={onClearStyle}>
          <Palette size={16} strokeWidth={1.75} />
        </Mark>
      ) : null}
      {acts?.length ? (
        <div className="acts">
          {acts.map((act) => (
            <button key={act.label} type="button" draggable={false} data-hint={act.label} aria-label={act.label} onClick={(event) => { event.stopPropagation(); act.onClick(); }}>
              {act.icon}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Tray({
  title,
  pictures,
  selected,
  onToggle,
  onDragStart,
  onReorder,
  actions,
  onQuickAssign,
  onQuickTrash,
  onEdit,
  onClearStyle,
  thumbVersion,
  upload,
  onFiles,
  inputRef,
  boxed,
}: {
  title: string;
  boxed?: boolean;
  pictures: Picture[];
  selected: string[];
  onToggle: (id: string) => void;
  onDragStart: (event: DragEvent, id: string) => void;
  onReorder?: (from: string, to: string) => void;
  actions: { label: string; onClick: () => void; disabled: boolean; icon?: "trash" }[];
  onQuickAssign?: (id: string) => void;
  onQuickTrash?: (id: string) => void;
  onEdit?: (id: string) => void;
  onClearStyle?: (id: string) => void;
  thumbVersion?: Record<string, number>;
  upload?: boolean;
  onFiles?: (files: FileList) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const [fileDrag, setFileDrag] = useState(0);
  const acceptingFiles = (event: DragEvent) => Boolean(upload && event.dataTransfer.types.includes("Files"));
  return (
    <section
      className={[boxed ? "panel" : "", fileDrag > 0 ? "is-file-target" : ""].filter(Boolean).join(" ") || undefined}
      onDragEnter={(event) => {
        if (!acceptingFiles(event)) return;
        event.preventDefault();
        setFileDrag((count) => count + 1);
      }}
      onDragOver={(event) => {
        if (!acceptingFiles(event)) return;
        event.preventDefault();
      }}
      onDragLeave={() => {
        if (!upload) return;
        setFileDrag((count) => Math.max(0, count - 1));
      }}
      onDrop={(event) => {
        setFileDrag(0);
        if (!upload || !onFiles || !event.dataTransfer.files.length) return;
        event.preventDefault();
        onFiles(event.dataTransfer.files);
      }}
    >
      <div className="section-head">
        <h1>{title}</h1>
        <div className="actions">
          {actions.map((action) => (
            <button key={action.label} type="button" className={action.icon ? "icon-action" : undefined} disabled={action.disabled} aria-label={action.label} onClick={action.onClick}>
              {action.icon === "trash" ? <Trash2 size={15} strokeWidth={1.75} /> : action.label}
            </button>
          ))}
        </div>
        {upload && onFiles && inputRef ? (
          <div className="upload-hint">
            <span>Drop images in this box</span>
            <button type="button" onClick={() => inputRef.current?.click()}>
              Upload
            </button>
            <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(event) => event.target.files && onFiles(event.target.files)} />
          </div>
        ) : null}
      </div>
      {fileDrag > 0 ? (
        <div className="drop-cover">
          <Download size={56} strokeWidth={1.5} aria-hidden="true" />
          <span>Drop Images</span>
        </div>
      ) : null}
      <ul className="thumbs">
        {pictures.map((picture) => (
          <li key={picture.id} className="thumb-wrap">
            <Shot
              src={shownSrc(picture, thumbVersion[picture.id])}
              alt={picture.name}
              selected={selected.includes(picture.id)}
              styled={isCustomStyle(picture.style)}
              onClearStyle={onClearStyle ? () => onClearStyle(picture.id) : undefined}
              onEdit={onEdit ? () => onEdit(picture.id) : undefined}
              draggable
              onOpen={() => onToggle(picture.id)}
              onDragStart={(event) => onDragStart(event, picture.id)}
              onDragOver={(event) => {
                if (!onReorder) return;
                event.preventDefault();
              }}
              onDrop={(event) => {
                if (!onReorder) return;
                event.preventDefault();
                const from = event.dataTransfer.getData("text/plain");
                if (from) onReorder(from, picture.id);
              }}
              acts={[
                onQuickAssign ? { label: "Auto assign", icon: <CalendarArrowUp size={16} strokeWidth={1.75} />, onClick: () => onQuickAssign(picture.id) } : undefined,
                onEdit ? { label: "Edit style", icon: <SquarePen size={16} strokeWidth={1.75} />, onClick: () => onEdit(picture.id) } : undefined,
                onQuickTrash ? { label: "Move to trash", icon: <Trash2 size={16} strokeWidth={1.75} />, onClick: () => onQuickTrash(picture.id) } : undefined,
              ].filter((act): act is Act => Boolean(act))}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
