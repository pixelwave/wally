import { pullTimeOf } from "./frame-clock";

const SETTINGS_KEY = "wally-settings";

export type Appearance = "auto" | "day" | "night";

export const IMAGE_LOOKS = ["balanced", "dynamic", "vivid", "soft", "grayscale"] as const;

export type ImageLook = (typeof IMAGE_LOOKS)[number];

export function imageLookOf(value: unknown): ImageLook {
  return IMAGE_LOOKS.includes(value as ImageLook) ? (value as ImageLook) : "balanced";
}

export type PortalSettings = {
  location: string;
  locationName: string;
  city: string;
  region: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  placeTimezone: string;
  hour12: boolean;
  updateTime: string;
  intervalHours: number;
  appearance: Appearance;
  defaultLook: ImageLook;
};

const FACTORY: PortalSettings = {
  location: "Manhattan, New York, United States",
  locationName: "",
  city: "",
  region: "",
  country: "",
  latitude: null,
  longitude: null,
  placeTimezone: "",
  hour12: false,
  updateTime: "01:00",
  intervalHours: 24,
  appearance: "day",
  defaultLook: "balanced",
};

export function appearanceOf(value: unknown): Appearance {
  return value === "auto" || value === "day" || value === "night" ? value : "day";
}

export function applyAppearance(appearance: Appearance) {
  const night =
    appearance === "night" ||
    (appearance === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = night ? "night" : "day";
}

export type TilesTone = "day" | "night";

export type PortalRecord = {
  location: string;
  locationName: string;
  city: string;
  region: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  placeTimezone: string;
  hour12: boolean;
  appearance: Appearance;
  customColors: (string | null)[];
  tilesTone: TilesTone;
  defaultLook: ImageLook;
};

const TONE_KEY = "wally-tiles-tone";

function colorOf(value: unknown) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : null;
}

export function readPortalRecord(): PortalRecord {
  const settings = readPortalSettings();
  let colors: unknown[] = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "") as { customColors?: unknown };
    if (Array.isArray(parsed.customColors)) colors = parsed.customColors;
  } catch {
    colors = [];
  }
  const tone = localStorage.getItem(TONE_KEY) === "night" ? "night" : "day";
  return {
    location: settings.location,
    locationName: settings.locationName,
    city: settings.city,
    region: settings.region,
    country: settings.country,
    latitude: settings.latitude,
    longitude: settings.longitude,
    placeTimezone: settings.placeTimezone,
    hour12: settings.hour12,
    appearance: settings.appearance,
    customColors: [colorOf(colors[0]), colorOf(colors[1]), colorOf(colors[2])],
    tilesTone: tone,
    defaultLook: settings.defaultLook,
  };
}

function writePortalLocal(record: PortalRecord) {
  let current: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "");
    if (parsed && typeof parsed === "object") current = parsed as Record<string, unknown>;
  } catch {
    current = {};
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...current, ...record, tilesTone: undefined }));
  localStorage.setItem(TONE_KEY, record.tilesTone);
}

export async function savePortalRecord(record: PortalRecord) {
  writePortalLocal(record);
  const response = await fetch("/api/portal", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(record),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { portal?: PortalRecord };
  if (!body.portal) return null;
  writePortalLocal(body.portal);
  return body.portal;
}

let portalSync: Promise<PortalRecord> | null = null;

export function syncPortalSettings() {
  if (!portalSync) {
    portalSync = resolvePortal().finally(() => {
      portalSync = null;
    });
  }
  return portalSync;
}

async function resolvePortal(): Promise<PortalRecord> {
  const local = readPortalRecord();
  const hasLocal = localStorage.getItem(SETTINGS_KEY) !== null || localStorage.getItem(TONE_KEY) !== null;
  try {
    const response = await fetch("/api/portal", { credentials: "include", cache: "no-store" });
    if (!response.ok) return local;
    const body = (await response.json()) as { stored?: boolean; portal?: PortalRecord };
    if (body.stored && body.portal) {
      writePortalLocal(body.portal);
      return body.portal;
    }
    if (!hasLocal) return local;
    const saved = await savePortalRecord(local);
    return saved ?? local;
  } catch {
    return local;
  }
}

export function readPortalSettings(): PortalSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "") as Partial<PortalSettings>;
    const latitude = typeof parsed.latitude === "number" ? parsed.latitude : null;
    const longitude = typeof parsed.longitude === "number" ? parsed.longitude : null;
    const hours = Number(parsed.intervalHours);
    return {
      ...FACTORY,
      ...parsed,
      location: typeof parsed.location === "string" && parsed.location.trim() ? parsed.location : FACTORY.location,
      locationName: typeof parsed.locationName === "string" ? parsed.locationName : "",
      city: latitude !== null ? parsed.city || "" : "",
      region: latitude !== null ? parsed.region || "" : "",
      country: latitude !== null ? parsed.country || "" : "",
      latitude,
      longitude,
      placeTimezone: latitude !== null && typeof parsed.placeTimezone === "string" ? parsed.placeTimezone : "",
      hour12: parsed.hour12 === true,
      updateTime: pullTimeOf(parsed.updateTime),
      intervalHours: Number.isInteger(hours) && hours >= 1 && hours <= 24 ? hours : FACTORY.intervalHours,
      appearance: appearanceOf(parsed.appearance),
      defaultLook: imageLookOf(parsed.defaultLook),
    };
  } catch {
    return FACTORY;
  }
}
