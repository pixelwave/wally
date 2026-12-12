// Absent style means balanced, cover, no turn. The adjusted frame is built when today's
// image is prepared. It is not stored next to the picture.
export type ImageStyle = {
  preset: string;
  scale: "cover" | "fit" | "custom";
  zoom: number;
  panX: number;
  panY: number;
  rotation: 0 | 90 | 180 | 270;
  mirror: boolean;
  background: "black" | "white" | "yellow" | "red" | "blue" | "green";
  exposure: number;
  saturation: number;
  toneMode: "contrast" | "scurve";
  contrast: number;
  strength: number;
  shadowBoost: number;
  highlightCompress: number;
  midpoint: number;
  colorMethod: "rgb" | "lab";
  dither: "floyd-steinberg" | "stucki" | "burkes" | "sierra";
  compressDynamicRange: boolean;
};

export type Picture = { id: string; src: string; name: string; raw?: string; style?: ImageStyle };

export type OverlaySetup = {
  enabled: boolean;
  templateId: string;
  html: string;
};

export type Library = {
  pictures: Picture[];
  assigned: Record<string, string>;
  usedIds: string[];
  trashed: string[];
  order: string[];
  overlayOff: string[];
  overlayOn: string[];
  overlay: OverlaySetup;
  weekHold: Record<string, string>;
  randomIfEmpty: boolean;
  autoPopulate: boolean;
};

export type PortalDay = {
  iso: string;
  weekday: string;
  date: number;
  monthName: string;
  year: number;
  src?: string;
  preview?: string;
  id?: string;
  current: boolean;
};

export const DEFAULT_OVERLAY: OverlaySetup = { enabled: true, templateId: "margin", html: "" };

export function overlayActive(overlay: OverlaySetup, overlayOn: string[], overlayOff: string[], id: string) {
  if (overlayOn.includes(id)) return true;
  if (overlayOff.includes(id)) return false;
  return overlay.enabled;
}

export const LIBRARY_URL = "/library.json";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

let memory: Library | null = null;
let pending: Library | null = null;
let pumping: Promise<void> | null = null;
let applied: Library | null = null;
let epoch = 0;

export function peekLibrary() {
  return memory;
}

export function seedLibrary(): Library {
  const pictures = Array.from({ length: 14 }, (_, index) => {
    const name = `${String(index + 1).padStart(2, "0")}.jpg`;
    return { id: `p${index + 1}`, src: `week/${name}`, name };
  });
  return {
    pictures,
    assigned: {},
    usedIds: ["p1", "p2"],
    trashed: [],
    order: pictures.map((picture) => picture.id),
    overlayOff: [],
    overlayOn: [],
    overlay: { ...DEFAULT_OVERLAY },
    weekHold: {},
    randomIfEmpty: false,
    autoPopulate: false,
  };
}

export function isoDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function addDays(date: Date, days: number) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function mondayOnOrBefore(date: Date) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  copy.setDate(copy.getDate() + (day === 0 ? -6 : 1 - day));
  return copy;
}

export function portalDay(library: Library, date: Date, today = isoDate(new Date())): PortalDay {
  const iso = isoDate(date);
  const id = library.assigned[iso];
  const picture = library.pictures.find((item) => item.id === id);
  return {
    iso,
    weekday: WEEKDAYS[date.getDay()],
    date: date.getDate(),
    monthName: date.toLocaleString("en-US", { month: "long" }),
    year: date.getFullYear(),
    src: picture?.src,
    preview: picture ? `/previews/${picture.id}.jpg` : undefined,
    id,
    current: iso === today,
  };
}

export function overlayFrameChoice(library: Library, today = isoDate(new Date())) {
  const byId = new Map(library.pictures.map((picture) => [picture.id, picture]));
  const scheduled = new Set(Object.values(library.assigned));
  const tomorrow = addDays(dateFromIso(today), 1);
  for (const date of Object.keys(library.assigned).filter((item) => item > today).sort()) {
    const id = library.assigned[date];
    const picture = byId.get(id);
    if (!picture || library.trashed.includes(id)) continue;
    return { src: picture.src, preview: `/previews/${picture.id}.jpg`, date: dateFromIso(date) };
  }
  const usable = (id: string, used: boolean) => {
    const picture = byId.get(id);
    return Boolean(picture) && !library.trashed.includes(id) && !scheduled.has(id) && library.usedIds.includes(id) === used;
  };
  const fresh = library.order.find((id) => usable(id, false));
  const used = library.order.find((id) => usable(id, true));
  const id = fresh ?? used;
  const picture = id ? byId.get(id) : undefined;
  return { src: picture?.src ?? null, preview: picture ? `/previews/${picture.id}.jpg` : null, date: tomorrow };
}

export function portalWeek(library: Library, start: Date, today = isoDate(new Date()), options?: { hold?: boolean }) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    const day = portalDay(library, date, today);
    if (day.src || !options?.hold) return day;
    const id = library.weekHold[day.iso];
    if (!id || library.trashed.includes(id)) return day;
    const picture = library.pictures.find((item) => item.id === id);
    if (!picture) return day;
    return { ...day, id, src: picture.src, preview: `/previews/${picture.id}.jpg` };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isPicture(value: unknown): value is Picture {
  return isRecord(value) && typeof value.id === "string" && typeof value.src === "string" && typeof value.name === "string";
}

function num(value: unknown, fallback: number) {
  const next = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(next) ? next : fallback;
}

function near(value: number, target: number) {
  return Math.abs(value - target) < 0.001;
}

const BACKGROUNDS = ["black", "white", "yellow", "red", "blue", "green"] as const;
const DITHERS = ["floyd-steinberg", "stucki", "burkes", "sierra"] as const;

export function isCustomStyle(style: ImageStyle | null | undefined) {
  if (!style) return false;
  if (style.scale !== "cover" || style.rotation !== 0 || style.mirror) return true;
  if (style.background !== "white") return true;
  if (style.toneMode !== "contrast" || style.colorMethod !== "rgb") return true;
  if (style.dither !== "floyd-steinberg" || !style.compressDynamicRange) return true;
  return !near(style.exposure, 1) || !near(style.saturation, 1) || !near(style.contrast, 1);
}

function readStyle(value: unknown): ImageStyle | undefined {
  if (!isRecord(value)) return undefined;
  const rotation = value.rotation === 90 || value.rotation === 180 || value.rotation === 270 ? value.rotation : 0;
  const background = BACKGROUNDS.find((ink) => ink === value.background) ?? "white";
  const dither = DITHERS.find((name) => name === value.dither) ?? "floyd-steinberg";
  const scale = value.scale === "fit" || value.scale === "custom" ? value.scale : "cover";
  const style: ImageStyle = {
    preset: typeof value.preset === "string" && value.preset ? value.preset : "balanced",
    scale,
    zoom: num(value.zoom, 1),
    panX: num(value.panX, 0),
    panY: num(value.panY, 0),
    rotation,
    mirror: value.mirror === true,
    background,
    exposure: num(value.exposure, 1),
    saturation: num(value.saturation, 1),
    toneMode: value.toneMode === "scurve" ? "scurve" : "contrast",
    contrast: num(value.contrast, 1),
    strength: num(value.strength, 0.9),
    shadowBoost: num(value.shadowBoost, 0),
    highlightCompress: num(value.highlightCompress, 1.5),
    midpoint: num(value.midpoint, 0.5),
    colorMethod: value.colorMethod === "lab" ? "lab" : "rgb",
    dither,
    compressDynamicRange: value.compressDynamicRange !== false,
  };
  return isCustomStyle(style) ? style : undefined;
}

function pictureFrom(value: Picture): Picture {
  const style = readStyle(value.style);
  const picture: Picture = { id: value.id, src: value.src, name: value.name };
  if (typeof value.raw === "string" && value.raw) picture.raw = value.raw;
  if (style) picture.style = style;
  return picture;
}

function stringList(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function settle(library: Library, today = isoDate(new Date())): Library {
  const ids = new Set(library.pictures.map((picture) => picture.id));
  const assigned: Record<string, string> = {};
  const used = new Set(library.usedIds.filter((id) => ids.has(id)));
  const taken = new Set<string>();
  const weekStart = isoDate(mondayOnOrBefore(dateFromIso(today)));
  const weekHold: Record<string, string> = {};
  for (const [date, id] of Object.entries(library.weekHold ?? {})) {
    if (date >= weekStart && date < today && ids.has(id) && !library.trashed.includes(id)) weekHold[date] = id;
  }
  for (const [date, id] of Object.entries(library.assigned)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !ids.has(id) || taken.has(id)) continue;
    taken.add(id);
    if (date < today) {
      used.add(id);
      if (date >= weekStart) weekHold[date] = id;
      continue;
    }
    assigned[date] = id;
  }
  const scheduled = new Set(Object.values(assigned));
  const overlay = isOverlay(library.overlay) ? library.overlay : { ...DEFAULT_OVERLAY };
  const order = [
    ...library.order.filter((id) => ids.has(id)),
    ...library.pictures.map((picture) => picture.id).filter((id) => !library.order.includes(id)),
  ];
  return {
    pictures: library.pictures,
    assigned,
    usedIds: [...used],
    trashed: library.trashed.filter((id) => ids.has(id)),
    order,
    overlayOff: library.overlayOff.filter((id) => scheduled.has(id) && !library.overlayOn.includes(id)),
    overlayOn: library.overlayOn.filter((id) => scheduled.has(id)),
    overlay,
    weekHold,
    randomIfEmpty: library.randomIfEmpty === true,
    autoPopulate: library.autoPopulate === true,
  };
}

function dateFromIso(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function isOverlay(value: unknown): value is OverlaySetup {
  return isRecord(value) && typeof value.enabled === "boolean" && typeof value.templateId === "string" && typeof value.html === "string";
}

export function parseLibrary(value: unknown, today = isoDate(new Date())) {
  if (!isRecord(value) || !Array.isArray(value.pictures)) return settle(seedLibrary(), today);
  return settle(
    {
      pictures: value.pictures.filter(isPicture).map(pictureFrom),
      assigned: isRecord(value.assigned) ? Object.fromEntries(Object.entries(value.assigned).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {},
      usedIds: stringList(value.usedIds),
      trashed: stringList(value.trashed),
      order: stringList(value.order),
      overlayOff: stringList(value.overlayOff),
      overlayOn: stringList(value.overlayOn),
      overlay: isOverlay(value.overlay) ? value.overlay : { ...DEFAULT_OVERLAY },
      weekHold: isRecord(value.weekHold) ? Object.fromEntries(Object.entries(value.weekHold).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {},
      randomIfEmpty: value.randomIfEmpty === true,
      autoPopulate: value.autoPopulate === true,
    },
    today,
  );
}

export function savePicturePlan(randomIfEmpty: boolean, autoPopulate: boolean): Promise<Library | null> {
  return fetch(LIBRARY_URL, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ randomIfEmpty, autoPopulate }),
  })
    .then(async (response) => {
      if (!response.ok) return null;
      const library = parseLibrary(await response.json());
      memory = library;
      return library;
    })
    .catch(() => null);
}

export async function loadLibrary(): Promise<Library> {
  if (pumping) {
    try {
      await pumping;
    } catch {
      // A failed save still leaves the last good file readable.
    }
  }
  const response = await fetch(LIBRARY_URL, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the image library");
  const library = parseLibrary(await response.json());
  memory = library;
  return library;
}

async function pumpSaves() {
  try {
    while (pending) {
      const snapshot = pending;
      pending = null;
      const response = await fetch(LIBRARY_URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: `${JSON.stringify(snapshot, null, 2)}\n`,
      });
      if (!response.ok) throw new Error("Could not save the image library");
      const type = response.headers.get("content-type") || "";
      const saved = type.includes("json") ? parseLibrary(await response.json()) : null;
      if (!pending) {
        applied = saved;
        if (saved) memory = saved;
      }
    }
  } finally {
    pumping = null;
    if (pending) pumping = pumpSaves();
  }
}

export function saveLibrary(library: Library): Promise<Library | null> {
  const seq = ++epoch;
  pending = settle(library);
  memory = pending;
  pumping ??= pumpSaves();
  return pumping.then(() => (seq === epoch ? applied : null));
}

export async function uploadOriginal(id: string, file: Blob, type: string) {
  const response = await fetch(`/api/images/${id}`, {
    method: "PUT",
    headers: { "Content-Type": type || "application/octet-stream" },
    body: file,
  });
  if (!response.ok) throw new Error("Could not store the image");
  const stored = (await response.json()) as { raw?: string; src?: string };
  if (!stored.raw || !stored.src) throw new Error("Could not store the image");
  return { raw: stored.raw, src: stored.src };
}

export async function deletePictureFiles(id: string) {
  await fetch(`/api/images/${id}`, { method: "DELETE" });
}
