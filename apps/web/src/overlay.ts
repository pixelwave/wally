import { readPortalSettings, syncPortalSettings } from "./portal-settings";

export type OverlayValues = Record<string, string>;

type Place = {
  city: string;
  region: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone: string;
  displayName: string;
};

export type BuiltinTemplate = {
  id: string;
  name: string;
  note: string;
  html: string;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const EVENTS = [
  { time: "11:00", title: "Gallery walk" },
  { time: "09:30", title: "Studio visit" },
  { time: "16:00", title: "Paper delivery" },
  { time: "13:00", title: "Client review" },
  { time: "10:00", title: "Print check" },
  { time: "18:30", title: "Opening" },
  { time: "12:00", title: "Market" },
];

const FALLBACK_PLACE: Place = {
  city: "Manhattan",
  region: "New York",
  country: "United States",
  latitude: 40.7831,
  longitude: -73.9712,
  timezone: "America/New_York",
  displayName: "",
};

function labelsFrom(place: Place) {
  const name = place.displayName.trim();
  if (!name) return { city: place.city, region: place.region, country: place.country };
  const parts = name.split(",").map((part) => part.trim()).filter(Boolean);
  return {
    city: parts[0] || "",
    region: parts[1] || "",
    country: parts.slice(2).join(", "),
  };
}

function syncPlace(): Place {
  const settings = readPortalSettings();
  const named = settings.location.split(",").map((part) => part.trim());
  const stored = settings.latitude !== null && settings.longitude !== null;
  return {
    city: stored && settings.city ? settings.city : named[0] || FALLBACK_PLACE.city,
    region: stored ? settings.region : named[1] || "",
    country: stored ? settings.country : named[2] || "",
    latitude: stored ? settings.latitude! : FALLBACK_PLACE.latitude,
    longitude: stored ? settings.longitude! : FALLBACK_PLACE.longitude,
    timezone: stored && settings.placeTimezone ? settings.placeTimezone : FALLBACK_PLACE.timezone,
    displayName: settings.locationName,
  };
}

async function geocode(name: string): Promise<Place | null> {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", name);
  url.searchParams.set("count", "1");
  url.searchParams.set("language", "en");
  const response = await fetch(url);
  if (!response.ok) return null;
  const body = (await response.json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number; timezone?: string }[] };
  const place = body.results?.[0];
  if (!place) return null;
  return {
    city: place.name,
    region: place.admin1 ?? "",
    country: place.country ?? "",
    latitude: place.latitude,
    longitude: place.longitude,
    timezone: place.timezone || "UTC",
    displayName: readPortalSettings().locationName,
  };
}

async function resolvePlace(): Promise<Place> {
  const settings = readPortalSettings();
  if (settings.latitude !== null && settings.longitude !== null && settings.city) {
    return syncPlace();
  }
  const query = settings.location.trim();
  if (!query) return { ...FALLBACK_PLACE, displayName: settings.locationName };
  try {
    const found = await geocode(query);
    if (found) return found;
  } catch {
    return { ...syncPlace(), latitude: Number.NaN, longitude: Number.NaN };
  }
  return { ...syncPlace(), latitude: Number.NaN, longitude: Number.NaN };
}

export function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function isoDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function degrees(value: number) {
  return `${Math.round(value)}°`;
}

function condition(code: number) {
  if (code === 0) return "Clear";
  if (code === 1) return "Mainly clear";
  if (code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Showers";
  if (code <= 86) return "Snow showers";
  return "Thunder";
}

function dateFields(date: Date, place: Place = syncPlace()): OverlayValues {
  const event = EVENTS[date.getDay()];
  const names = labelsFrom(place);
  return {
    weekday: WEEKDAYS[date.getDay()],
    "weekday.short": WEEKDAYS_SHORT[date.getDay()],
    day: String(date.getDate()),
    month: MONTHS[date.getMonth()],
    "month.short": MONTHS_SHORT[date.getMonth()],
    year: String(date.getFullYear()),
    city: names.city,
    region: names.region,
    country: names.country,
    "event.time": event.time,
    "event.title": event.title,
    "event.1.time": event.time,
    "event.1.title": event.title,
    "event.2.time": "",
    "event.2.title": "",
    "event.3.time": "",
    "event.3.title": "",
  };
}

function forecastFields(start: Date, days: { temp: string; rain: string; condition: string }[]): OverlayValues {
  const values: OverlayValues = {};
  for (let index = 0; index < 3; index += 1) {
    const date = addDays(start, index + 1);
    const day = days[index];
    const key = `forecast.${index + 1}`;
    values[`${key}.weekday`] = WEEKDAYS_SHORT[date.getDay()];
    values[`${key}.temp`] = day?.temp ?? "—";
    values[`${key}.rain`] = day?.rain ?? "—";
    values[`${key}.condition`] = day?.condition ?? "—";
  }
  return values;
}

export function sampleValues(date: Date, place: Place = syncPlace()): OverlayValues {
  return {
    ...dateFields(date, place),
    temp: "14°",
    condition: "Partly cloudy",
    rain: "20%",
    high: "16°",
    low: "9°",
    ...forecastFields(date, [
      { temp: "15°", rain: "10%", condition: "Clear" },
      { temp: "13°", rain: "40%", condition: "Rain" },
      { temp: "12°", rain: "30%", condition: "Cloudy" },
    ]),
  };
}

type Daily = {
  time?: string[];
  weather_code?: number[];
  temperature_2m_max?: number[];
  temperature_2m_min?: number[];
  precipitation_probability_max?: number[];
};

function valuesFromDaily(daily: Daily, date: Date, place: Place): OverlayValues | null {
  const index = daily.time?.indexOf(isoDate(date)) ?? -1;
  if (index < 0) return null;
  const at = (list: number[] | undefined, offset: number) => list?.[index + offset];
  const one = (offset: number) => ({
    temp: degrees(at(daily.temperature_2m_max, offset) ?? 0),
    rain: `${Math.round(at(daily.precipitation_probability_max, offset) ?? 0)}%`,
    condition: condition(at(daily.weather_code, offset) ?? 0),
  });
  const shown = one(0);
  return {
    ...dateFields(date, place),
    temp: shown.temp,
    condition: shown.condition,
    rain: shown.rain,
    high: shown.temp,
    low: degrees(at(daily.temperature_2m_min, 0) ?? 0),
    ...forecastFields(date, [one(1), one(2), one(3)]),
  };
}

const DEFAULT_WEATHER_URL = "https://api.open-meteo.com/v1/forecast";

async function weatherEndpoint() {
  try {
    const response = await fetch("/api/weather", { credentials: "include", cache: "no-store" });
    if (response.ok) {
      const body = (await response.json()) as { url?: string };
      if (typeof body.url === "string" && body.url.startsWith(DEFAULT_WEATHER_URL)) return body.url;
    }
  } catch {
    return DEFAULT_WEATHER_URL;
  }
  return DEFAULT_WEATHER_URL;
}

async function fetchDaily(place: Place) {
  if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) return null;
  const url = new URL(await weatherEndpoint());
  url.searchParams.set("latitude", String(place.latitude));
  url.searchParams.set("longitude", String(place.longitude));
  url.searchParams.set("timezone", place.timezone || "UTC");
  url.searchParams.set("past_days", "7");
  url.searchParams.set("forecast_days", "16");
  url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max");
  const response = await fetch(url);
  if (!response.ok) return null;
  const body = (await response.json()) as { daily?: Daily };
  return body.daily?.time?.length ? body.daily : null;
}

type CalendarDay = { date: string; time: string; title: string };

const EVENT_SLOTS = 3;

function clockLabel(time: string, hour12: boolean) {
  if (!time) return "All day";
  if (!hour12) return time;
  const [hourText, minute] = time.split(":");
  const hour = Number(hourText);
  if (!Number.isInteger(hour) || minute === undefined) return time;
  const suffix = hour >= 12 ? "PM" : "AM";
  return `${hour % 12 || 12}:${minute} ${suffix}`;
}

async function fetchCalendar(): Promise<Map<string, CalendarDay[]> | null> {
  const response = await fetch("/api/calendar", { credentials: "include", cache: "no-store" });
  if (!response.ok) return null;
  const body = (await response.json()) as { configured?: boolean; events?: CalendarDay[] };
  if (!body.configured) return null;
  const map = new Map<string, CalendarDay[]>();
  for (const event of body.events ?? []) {
    const list = map.get(event.date) ?? [];
    if (list.length >= EVENT_SLOTS) continue;
    list.push(event);
    map.set(event.date, list);
  }
  return map;
}

function withCalendar(values: OverlayValues, date: Date, calendar: Map<string, CalendarDay[]> | null, hour12: boolean) {
  if (!calendar) return values;
  const events = calendar.get(isoDate(date)) ?? [];
  const next = { ...values };
  for (let index = 0; index < EVENT_SLOTS; index += 1) {
    const event = events[index];
    next[`event.${index + 1}.time`] = event ? clockLabel(event.time, hour12) : "";
    next[`event.${index + 1}.title`] = event?.title ?? "";
  }
  next["event.time"] = next["event.1.time"];
  next["event.title"] = next["event.1.title"];
  return next;
}

export async function loadValues(date: Date): Promise<{ values: OverlayValues; live: boolean }> {
  await syncPortalSettings();
  const place = await resolvePlace();
  const fallback = sampleValues(date, place);
  const hour12 = readPortalSettings().hour12;
  try {
    const [daily, calendar] = await Promise.all([fetchDaily(place), fetchCalendar()]);
    const values = daily ? valuesFromDaily(daily, date, place) ?? fallback : fallback;
    return { values: withCalendar(values, date, calendar, hour12), live: Boolean(daily) };
  } catch {
    return { values: fallback, live: false };
  }
}

export async function loadValueMap(dates: Date[]) {
  await syncPortalSettings();
  const place = await resolvePlace();
  const hour12 = readPortalSettings().hour12;
  const map = Object.fromEntries(dates.map((date) => [isoDate(date), sampleValues(date, place)]));
  try {
    const [daily, calendar] = await Promise.all([fetchDaily(place), fetchCalendar()]);
    for (const date of dates) {
      const values = daily ? valuesFromDaily(daily, date, place) : null;
      map[isoDate(date)] = withCalendar(values ?? map[isoDate(date)], date, calendar, hour12);
    }
  } catch {
    return map;
  }
  return map;
}

function escapeText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function applyOverlay(html: string, values: OverlayValues) {
  const keys = Object.keys(values).sort((a, b) => b.length - a.length);
  let next = html;
  for (const key of keys) {
    next = next.replaceAll(`{{${key}}}`, escapeText(values[key]));
  }
  return next;
}

export function sanitizeOverlay(source: string) {
  return source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*$/gi, "")
    .replace(/<\/?(iframe|object|embed|link|meta)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, "")
    .replace(/\son\w+\s*=\s*[^\s>]+/gi, "")
    .replace(/javascript:/gi, "")
    .replace(/@import[^;]+;/gi, "");
}

export function overlayMarkup(html: string, values: OverlayValues) {
  const clean = sanitizeOverlay(applyOverlay(html, values));
  const styles = [...clean.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1]).join("\n");
  const bodyMatch = clean.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const body = (bodyMatch ? bodyMatch[1] : clean.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")).replace(/<\/?(html|head|body)\b[^>]*>/gi, "");
  return `<style>
    :host { background: transparent; }
    .stage { position: absolute; inset: 0; }
    ${styles}
  </style><div class="stage">${body}</div>`;
}

export type TilesTone = "day" | "night";

export function withTilesTone(html: string, tone: TilesTone) {
  const day = html.replace('class="tiles is-night"', 'class="tiles"');
  return tone === "night" ? day.replace('class="tiles"', 'class="tiles is-night"') : day;
}

const TILES = `<style>
  .tiles .roman { font-family: "Iowan Fig", Palatino, "Palatino Linotype", "Times New Roman", serif; font-weight: 400; font-style: normal; }
  .tiles .italic { font-family: "Iowan Fig", Palatino, "Palatino Linotype", "Times New Roman", serif; font-weight: 400; font-style: italic; }
  .tiles .sans { font-family: "Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif; font-style: normal; }
  .tiles .comp-wd,
  .tiles .comp-num,
  .tiles .comp-month,
  .tiles .comp-city,
  .tiles .comp-cloud,
  .tiles .comp-temp,
  .tiles .comp-drop,
  .tiles .comp-rain,
  .tiles .comp-mark,
  .tiles .comp-times,
  .tiles .comp-titles { color: #000; }
  .tiles .comp-row {
    position: absolute; left: 30px; right: 30px; top: 1370px; height: 200px;
    display: flex; gap: 15px; align-items: stretch;
  }
  .tiles .comp-plate {
    position: relative; height: 200px; min-width: 0; box-sizing: border-box;
    flex: 1 1 auto; background: rgba(255, 255, 255, 0.7);
  }
  .tiles .comp-day {
    display: flex; flex-direction: column; align-items: center; justify-content: space-between;
    padding: 20px 18px 16px;
  }
  .tiles .comp-weather {
    display: flex; flex-direction: column; align-items: center;
    padding: 20px 16px 0;
  }
  .tiles .comp-day,
  .tiles .comp-weather { min-width: max-content; }
  .tiles .comp-cal {
    display: flex; align-items: center; padding: 0 24px 0 48px;
  }
  .tiles .comp-wd,
  .tiles .comp-city {
    height: 24px; margin: 0; font-size: 20px; font-weight: 600; line-height: 24px;
    letter-spacing: 0.2em; text-align: center; text-transform: uppercase;
    white-space: nowrap;
  }
  .tiles .comp-num {
    margin: 0; font-size: 100px; line-height: 0.82; text-align: center;
  }
  .tiles .comp-month {
    margin: 0; font-size: 24px; line-height: 33px; text-align: center; white-space: nowrap;
  }
  .tiles .comp-wx,
  .tiles .comp-wet { display: flex; align-items: center; justify-content: center; width: max-content; }
  .tiles .comp-wx { height: 96px; margin-top: 8px; gap: 8px; }
  .tiles .comp-wet { height: 36px; gap: 2px; }
  .tiles .comp-wx .comp-cloud,
  .tiles .comp-wx .comp-temp,
  .tiles .comp-wet .comp-drop,
  .tiles .comp-wet .comp-rain { position: static; left: auto; top: auto; }
  .tiles .comp-wx .comp-cloud { width: 77px; height: 77px; flex: none; }
  .tiles .comp-cloud .wx { display: none; width: 100%; height: 100%; }
  .tiles .comp-cloud .wx svg { width: 100%; height: 100%; display: block; }
  .tiles .comp-cloud[data-condition="Clear"] .wx-clear { display: block; }
.tiles .comp-cloud[data-condition="Mainly clear"] .wx-mainly { display: block; }
.tiles .comp-cloud[data-condition="Partly cloudy"] .wx-partly { display: block; }
.tiles .comp-cloud[data-condition="Overcast"] .wx-overcast { display: block; }
.tiles .comp-cloud[data-condition="Fog"] .wx-fog { display: block; }
.tiles .comp-cloud[data-condition="Drizzle"] .wx-drizzle { display: block; }
.tiles .comp-cloud[data-condition="Rain"] .wx-rain { display: block; }
.tiles .comp-cloud[data-condition="Snow"] .wx-snow { display: block; }
.tiles .comp-cloud[data-condition="Showers"] .wx-showers { display: block; }
.tiles .comp-cloud[data-condition="Snow showers"] .wx-snow-showers { display: block; }
.tiles .comp-cloud[data-condition="Thunder"] .wx-thunder { display: block; }
  .tiles .comp-temp { margin: 0; font-size: 70px; line-height: 0.8; }
  .tiles .comp-drop { width: 28px; height: 28px; flex: none; transform: translateY(-1px); }
  .tiles .comp-drop svg { width: 100%; height: 100%; display: block; }
  .tiles .comp-rain { margin: 0; font-size: 20px; font-weight: 600; line-height: 1; text-transform: uppercase; }
  .tiles .comp-mark { width: 96px; height: 96px; flex: none; }
  .tiles .comp-mark svg { width: 100%; height: 100%; display: block; }
  .tiles .comp-rule { width: 2px; height: 60px; flex: none; margin-left: 28px; background: #000; }
  .tiles.is-night .comp-plate { background: rgba(0, 0, 0, 0.7); }
  .tiles.is-night .comp-wd,
  .tiles.is-night .comp-city,
  .tiles.is-night .comp-num,
  .tiles.is-night .comp-month,
  .tiles.is-night .comp-temp,
  .tiles.is-night .comp-rain,
  .tiles.is-night .comp-cloud,
  .tiles.is-night .comp-drop,
  .tiles.is-night .comp-mark,
  .tiles.is-night .comp-times p,
  .tiles.is-night .comp-titles p { color: #fff; }
  .tiles.is-night .comp-rule { background: #fff; }
  .tiles .comp-times,
  .tiles .comp-titles { display: flex; flex-direction: column; height: 165px; min-width: 0; }
  .tiles .comp-times:has(p:nth-child(3):empty),
  .tiles .comp-titles:has(p:nth-child(3):empty) { justify-content: center; }
  .tiles .comp-times { width: max-content; flex: none; margin-left: 34px; }
  .tiles .comp-titles { width: max-content; flex: 1 1 auto; margin-left: 8px; }
  .tiles .comp-times p,
  .tiles .comp-titles p { margin: 0; height: 55px; font-size: 26px; line-height: 55px; color: #000; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .tiles .comp-times p:empty,
  .tiles .comp-titles p:empty { display: none; }
  .tiles .comp-times p { font-weight: 400; font-variant-numeric: tabular-nums lining-nums; }
  .tiles .comp-titles p { font-weight: 700; }

  .tiles .comp-now { display: contents; }
  .tiles .one-rule,
  .tiles .cast-strip { display: none; }
  .tiles:not(:has(.comp-times p:not(:empty))) .comp-cal { display: none; }
  .tiles:not(:has(.comp-times p:not(:empty))) .comp-day { flex: 0 0 auto; }
  .tiles:not(:has(.comp-times p:not(:empty))) .comp-weather {
    flex: 1 1 auto; flex-direction: row; align-items: stretch; padding: 0; min-width: 0;
  }
  .tiles:not(:has(.comp-times p:not(:empty))) .comp-now {
    display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
    width: 250px; flex: none; box-sizing: border-box; padding: 20px 16px 0;
  }
  .tiles:not(:has(.comp-times p:not(:empty))) .one-rule {
    display: block; width: 2px; height: 152px; margin: 24px 0; flex: none; background: #000;
  }
  .tiles:not(:has(.comp-times p:not(:empty))) .cast-strip {
    display: grid; flex: 1; grid-template-columns: repeat(3, minmax(0, 1fr)); height: 100%; color: #000;
  }
  .tiles .cast-col {
    display: flex; flex-direction: column; align-items: center; justify-content: space-between;
    padding: 20px 8px 18px; text-align: center; min-width: 0;
  }
  .tiles .cast-now { display: flex; align-items: center; gap: 8px; }
  .tiles .cast-col .k { margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; letter-spacing: 0.14em; text-transform: uppercase; }
  .tiles .cast-col .t { margin: 0; font-size: 40px; line-height: 0.85; }
  .tiles .cast-col .r { margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; }
  .tiles .cast-col .comp-cloud { width: 48px; height: 48px; flex: none; }
  .tiles.is-night .one-rule { background: #fff; }
  .tiles.is-night .cast-strip,
  .tiles.is-night .cast-col .k,
  .tiles.is-night .cast-col .t,
  .tiles.is-night .cast-col .r,
  .tiles.is-night .cast-col .comp-cloud { color: #fff; }
</style>
<div class="tiles">
  <div class="comp-row">
    <div class="comp-plate comp-day">
      <p class="comp-wd sans">{{weekday}}</p>
      <p class="comp-num roman">{{day}}</p>
      <p class="comp-month italic">{{month}} {{year}}</p>
    </div>
    <div class="comp-plate comp-weather">
      <div class="comp-now">
      <p class="comp-city sans">{{city}}</p>
      <div class="comp-wx">
  <span class="comp-cloud" data-condition="{{condition}}">
    <span class="wx wx-clear"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.37 14.62c0-.24.08-.45.25-.62c.17-.16.38-.24.6-.24h2.04c.23 0 .42.08.58.25c.15.17.23.37.23.61s-.07.44-.22.61s-.35.25-.58.25H5.23c-.23 0-.43-.08-.6-.25a.83.83 0 0 1-.26-.61m2.86 6.93c0-.23.08-.43.23-.61l1.47-1.43c.15-.16.35-.23.59-.23s.44.08.6.23s.24.34.24.57c0 .24-.08.46-.24.64L8.7 22.14q-.615.48-1.23 0a.8.8 0 0 1-.24-.59m0-13.84c0-.23.08-.43.23-.61c.2-.17.41-.25.64-.25c.22 0 .42.08.59.24l1.43 1.47c.16.15.24.35.24.59q0 .36-.24.6c-.24.24-.36.24-.6.24s-.44-.08-.59-.24L7.47 8.32a.84.84 0 0 1-.24-.61m2.55 6.91c0-.93.23-1.8.7-2.6s1.1-1.44 1.91-1.91s1.67-.7 2.6-.7c.7 0 1.37.14 2.02.42c.64.28 1.2.65 1.66 1.12c.47.47.84 1.02 1.11 1.66s.41 1.32.41 2.02c0 .94-.23 1.81-.7 2.61s-1.1 1.43-1.9 1.9s-1.67.7-2.61.7s-1.81-.23-2.61-.7s-1.43-1.1-1.9-1.9c-.45-.81-.69-1.68-.69-2.62m1.7 0c0 .98.34 1.81 1.03 2.5c.68.69 1.51 1.04 2.49 1.04s1.81-.35 2.5-1.04s1.04-1.52 1.04-2.5c0-.96-.35-1.78-1.04-2.47c-.69-.68-1.52-1.02-2.5-1.02c-.97 0-1.8.34-2.48 1.02c-.7.69-1.04 1.51-1.04 2.47m2.66 7.78c0-.24.08-.44.25-.6s.37-.24.6-.24c.24 0 .45.08.61.24s.24.36.24.6v1.99c0 .24-.08.45-.25.62s-.37.25-.6.25s-.44-.08-.6-.25a.85.85 0 0 1-.25-.62zm0-15.5V4.86c0-.23.08-.43.25-.6S14.76 4 15 4s.43.08.6.25s.25.37.25.6V6.9c0 .23-.08.42-.25.58s-.37.23-.6.23s-.44-.08-.6-.23s-.26-.35-.26-.58m5.52 13.18c0-.23.08-.42.23-.56c.15-.16.34-.23.56-.23c.24 0 .44.08.6.23l1.46 1.43c.16.17.24.38.24.61s-.08.43-.24.59q-.6.465-1.2 0l-1.42-1.42a.97.97 0 0 1-.23-.65m0-10.92c0-.25.08-.45.23-.59l1.42-1.47a.84.84 0 0 1 .59-.24c.24 0 .44.08.6.25c.17.17.25.37.25.6c0 .25-.08.46-.24.62l-1.46 1.43q-.27.24-.6.24c-.23 0-.41-.08-.56-.24s-.23-.36-.23-.6m2.26 5.46c0-.24.08-.44.24-.62q.24-.24.57-.24h2.02c.23 0 .43.09.6.26s.26.37.26.6s-.09.43-.26.6s-.37.25-.6.25h-2.02c-.23 0-.43-.08-.58-.25s-.23-.36-.23-.6"/></svg></span>
<span class="wx wx-mainly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.09 13.43c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.7c-.29 0-.53.09-.72.28c-.19.17-.28.41-.28.71m1.77 6.18c0 .97.35 1.81 1.06 2.52s1.54 1.06 2.51 1.06h6.86q1.455 0 2.49-1.05c.69-.7 1.04-1.54 1.04-2.53q0-.72-.21-1.23c.83-.53 1.49-1.24 1.97-2.12s.73-1.83.73-2.84c0-.81-.16-1.59-.48-2.33a6.1 6.1 0 0 0-1.28-1.91a6.1 6.1 0 0 0-1.91-1.28c-.74-.32-1.51-.48-2.32-.48c-1.09 0-2.1.27-3.02.81s-1.65 1.27-2.18 2.18c-.53.92-.79 1.92-.79 3.01v.34q-1.5.855-1.98 2.49c-.76.24-1.36.66-1.81 1.27a3.44 3.44 0 0 0-.68 2.09M6.42 5.45c0 .28.09.51.26.67l1.61 1.69q.705.54 1.41 0c.19-.19.28-.42.28-.7c0-.27-.09-.5-.28-.7L8.05 4.76c-.21-.19-.45-.29-.7-.29c-.28 0-.51.09-.68.28s-.25.42-.25.7m.42 14.16c0-.42.13-.78.4-1.08q.405-.45 1.02-.51l.62-.08c.13 0 .2-.08.2-.23l.09-.56c.07-.58.31-1.06.73-1.44c.42-.39.91-.58 1.48-.58c.58 0 1.09.19 1.51.58q.645.585.75 1.44l.08.65c.06.15.14.23.24.23h1.32c.43 0 .8.16 1.12.47s.47.68.47 1.12c0 .45-.16.83-.47 1.15s-.69.48-1.12.48H8.43c-.45 0-.83-.16-1.13-.48c-.31-.32-.46-.71-.46-1.16m4.42-6.39c.07-1.09.49-2.01 1.27-2.76c.77-.74 1.71-1.12 2.79-1.12c1.11 0 2.06.4 2.84 1.19s1.17 1.76 1.17 2.89q0 1.05-.51 1.95c-.34.6-.8 1.08-1.38 1.45c-.59-.49-1.27-.73-2.03-.73c-.29-.88-.81-1.57-1.54-2.09s-1.56-.78-2.48-.78zm3.09-8.75c0 .27.1.51.29.7s.42.29.69.29c.28 0 .51-.1.7-.29a.95.95 0 0 0 .29-.7V2.13c0-.26-.1-.48-.29-.66a.97.97 0 0 0-.7-.27q-.405 0-.69.27c-.19.18-.29.4-.29.66zm6.32 15.23c0 .27.09.5.27.7l1.64 1.62q.63.63 1.41 0c.18-.17.26-.39.26-.68c0-.27-.09-.49-.26-.67L22.3 19a.95.95 0 0 0-.68-.25c-.28 0-.5.09-.68.27s-.27.41-.27.68m0-12.61q0 .42.27.72c.18.18.41.27.68.27s.5-.09.68-.27l1.69-1.69c.18-.17.26-.39.26-.67s-.1-.51-.29-.69s-.42-.28-.7-.28c-.26 0-.49.1-.68.29L20.94 6.4q-.27.27-.27.69m2.58 6.34c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.69c-.29 0-.53.09-.72.28c-.19.17-.29.41-.29.71"/></svg></span>
<span class="wx wx-partly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.9q0 1.35.66 2.49c.66 1.14 1.04 1.36 1.8 1.8s1.58.66 2.47.66h10.83c.89 0 1.72-.22 2.48-.66s1.37-1.04 1.81-1.8s.67-1.59.67-2.49c0-.66-.14-1.33-.42-2c.76-.92 1.14-2.03 1.14-3.3c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67s-1.02-.85-1.67-1.12c-.65-.28-1.33-.41-2.04-.41c-1.48 0-2.77.58-3.88 1.74q-1.155-.66-2.7-.66c-1.41 0-2.65.44-3.73 1.31a5.8 5.8 0 0 0-2.08 3.35c-1.12.26-2.03.83-2.74 1.73s-1.07 1.92-1.07 3.07m1.71 0c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.03c.12 0 .19-.06.19-.18l.07-.54c.14-1.08.61-1.99 1.41-2.71c.8-.73 1.74-1.09 2.81-1.09c1.1 0 2.06.37 2.87 1.1a4 4 0 0 1 1.37 2.71l.07.58c.02.11.09.17.21.17h1.61q1.32 0 2.28.96c.64.64.96 1.39.96 2.27c0 .91-.32 1.68-.95 2.32s-1.4.96-2.28.96H6.49c-.88 0-1.63-.32-2.27-.97c-.63-.65-.95-1.42-.95-2.32m6.7-12.27q0 .36.24.63l.66.64c.25.19.46.27.64.25c.21 0 .39-.09.55-.26s.24-.38.24-.62s-.09-.44-.26-.59l-.59-.66a.9.9 0 0 0-.61-.24c-.24 0-.45.08-.62.25c-.17.16-.25.36-.25.6m5.34 4.43c.69-.67 1.51-1 2.45-1c.99 0 1.83.34 2.52 1.03s1.04 1.52 1.04 2.51c0 .62-.17 1.24-.51 1.84c-.97-.96-2.13-1.44-3.49-1.44H17c-.25-1.09-.81-2.07-1.69-2.94m1.63-5.28c0 .26.08.46.23.62s.35.23.59.23c.26 0 .46-.08.62-.23c.16-.16.23-.36.23-.62V1.73c0-.24-.08-.43-.24-.59s-.36-.23-.61-.23c-.24 0-.43.08-.59.23s-.23.35-.23.59zm5.52 2.29c0 .26.07.46.22.62c.21.16.42.24.62.24c.18 0 .38-.08.59-.24l1.43-1.43c.16-.18.24-.39.24-.64q0-.36-.24-.6a.8.8 0 0 0-.59-.24c-.24 0-.43.08-.58.24l-1.47 1.43c-.15.19-.22.39-.22.62m.79 11.84c0 .24.08.45.25.63l.65.63c.15.16.34.24.58.24s.44-.08.6-.25a.86.86 0 0 0 .24-.62c0-.22-.08-.42-.24-.58l-.65-.65a.78.78 0 0 0-.57-.24q-.36 0-.6.24c-.17.16-.26.36-.26.6m1.47-6.31c0 .23.09.42.26.58c.16.16.37.24.61.24h2.04c.23 0 .42-.08.58-.23s.23-.35.23-.59s-.08-.44-.23-.6s-.35-.25-.58-.25h-2.04c-.24 0-.44.08-.61.25a.8.8 0 0 0-.26.6"/></svg></span>
<span class="wx wx-overcast"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.89 17.6c0-.99.31-1.88.93-2.65s1.41-1.27 2.38-1.49c.26-1.17.85-2.14 1.78-2.88c.93-.75 2-1.12 3.22-1.12c1.18 0 2.24.36 3.16 1.09c.93.73 1.53 1.66 1.8 2.8h.27c1.18 0 2.18.41 3.01 1.24s1.25 1.83 1.25 3c0 1.18-.42 2.18-1.25 3.01s-1.83 1.25-3.01 1.25H8.16c-.58 0-1.13-.11-1.65-.34s-.99-.51-1.37-.89s-.68-.84-.91-1.36s-.34-1.09-.34-1.66m1.45 0c0 .76.28 1.42.82 1.96s1.21.82 1.99.82h9.28c.77 0 1.44-.27 1.99-.82s.83-1.2.83-1.96s-.27-1.42-.83-1.96c-.55-.54-1.21-.82-1.99-.82h-1.39q-.15 0-.15-.15l-.07-.49c-.1-.94-.5-1.73-1.19-2.35s-1.51-.93-2.45-.93s-1.76.31-2.46.94c-.7.62-1.09 1.41-1.18 2.34l-.07.42c0 .1-.05.15-.16.15l-.45.07c-.72.06-1.32.36-1.81.89c-.46.53-.71 1.16-.71 1.89m8.85-8.72c-.1.09-.08.16.07.21c.43.19.79.37 1.08.55c.11.03.19.02.22-.03c.61-.57 1.31-.86 2.12-.86s1.5.27 2.1.81c.59.54.92 1.21.99 2l.09.64h1.42c.65 0 1.21.23 1.68.7s.7 1.02.7 1.66c0 .6-.21 1.12-.62 1.57s-.92.7-1.53.77c-.1 0-.15.05-.15.16v1.13c0 .11.05.16.15.16c1.01-.06 1.86-.46 2.55-1.19s1.04-1.6 1.04-2.6c0-1.06-.37-1.96-1.12-2.7c-.75-.75-1.65-1.12-2.7-1.12h-.15c-.26-1-.81-1.82-1.65-2.47c-.83-.65-1.77-.97-2.8-.97c-1.4-.01-2.57.52-3.49 1.58"/></svg></span>
<span class="wx wx-fog"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M2.62 21.05c0-.24.08-.45.25-.61q.255-.24.63-.24h18.67a.82.82 0 0 1 .85.85c0 .23-.08.43-.25.58c-.17.16-.37.23-.6.23H3.5c-.25 0-.46-.08-.63-.23a.76.76 0 0 1-.25-.58m2.62-3.14c0-.24.09-.44.26-.6c.15-.15.35-.23.59-.23h18.67c.23 0 .42.08.58.24s.23.35.23.59s-.08.44-.23.6c-.16.17-.35.25-.58.25H6.09c-.24 0-.44-.08-.6-.25a.82.82 0 0 1-.25-.6m.13-2.39c0 .09.05.13.15.13h1.43c.06 0 .13-.05.2-.16c.24-.52.59-.94 1.06-1.27s.99-.52 1.55-.56l.55-.07c.11 0 .17-.06.17-.18l.07-.5c.11-1.08.56-1.98 1.37-2.7q1.215-1.08 2.85-1.08c1.08 0 2.02.36 2.83 1.07c.8.71 1.26 1.61 1.37 2.68l.08.57c0 .11.07.17.2.17h1.59c.64 0 1.23.17 1.76.52s.92.8 1.18 1.37c.07.11.14.16.21.16h1.43c.12 0 .17-.07.14-.23c-.29-1.02-.88-1.86-1.74-2.51c-.87-.65-1.86-.97-2.97-.97h-.32q-.495-1.995-2.1-3.27c-1.605-1.275-2.28-1.27-3.65-1.27c-1.4 0-2.64.44-3.73 1.32s-1.78 2-2.09 3.36c-.85.2-1.6.6-2.24 1.21s-1.09 1.33-1.34 2.18v-.04c-.01 0-.01.03-.01.07m1.61 8.59c0-.24.09-.43.26-.59c.15-.15.35-.23.6-.23h18.68c.24 0 .44.08.6.23c.17.16.25.35.25.58c0 .24-.08.44-.25.61s-.37.25-.6.25H7.84c-.23 0-.43-.09-.6-.26a.77.77 0 0 1-.26-.59"/></svg></span>
<span class="wx wx-drizzle"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.01-2.48 2.1-3.35s2.35-1.31 3.76-1.31c1.38 0 2.6.43 3.68 1.27A5.88 5.88 0 0 1 20.1 12h.31c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47q0 2.01-1.38 3.45c-1.38 1.44-2.05 1.47-3.38 1.51c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.86-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.32-1.62-.98-2.26q-.975-.96-2.31-.96h-1.6c-.12 0-.19-.06-.19-.17l-.07-.58a4.1 4.1 0 0 0-1.38-2.71c-.82-.73-1.77-1.1-2.85-1.1c-1.09 0-2.05.36-2.86 1.09s-1.27 1.63-1.38 2.71l-.06.54c0 .12-.07.18-.2.18l-.53.03c-.82.04-1.51.37-2.09 1s-.86 1.37-.86 2.22c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.08-1.37-3.41m5.93.88c0-.24.12-.57.37-.99c.24-.42.47-.75.68-1.01c.21-.24.34-.38.38-.42l.36.4c.26.28.5.61.72 1.02c.22.4.33.74.33 1c0 .39-.13.72-.4.98s-.6.39-1 .39c-.39 0-.73-.13-1.01-.4c-.29-.26-.43-.59-.43-.97m2.98 3.99c0-.28.08-.59.24-.96s.35-.7.59-1.02c.18-.26.4-.54.67-.84c.26-.3.46-.52.6-.65c.07-.06.15-.14.24-.23l.24.23c.38.33.8.82 1.27 1.46c.24.33.43.68.59 1.04s.23.68.23.97c0 .64-.23 1.19-.68 1.65s-1.01.68-1.66.68c-.64 0-1.19-.23-1.65-.67c-.46-.46-.68-1.01-.68-1.66m1.47-6.66c0-.42.32-.95.97-1.6l.24.25c.18.21.33.45.48.71c.14.26.22.47.22.64c0 .26-.09.48-.28.66c-.18.18-.4.28-.66.28c-.27 0-.5-.09-.69-.28a.87.87 0 0 1-.28-.66"/></svg></span>
<span class="wx wx-rain"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.02-2.48 2.11-3.36s2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47c0 .88-.21 1.69-.63 2.44s-1 1.35-1.73 1.8s-1.53.69-2.4.71c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.33-1.62-.98-2.26s-1.42-.96-2.31-.96h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58a4.08 4.08 0 0 0-1.39-2.71c-.82-.73-1.76-1.09-2.85-1.09s-2.05.36-2.85 1.09a4.02 4.02 0 0 0-1.36 2.71l-.07.53c0 .12-.07.19-.2.19l-.53.03c-.83.1-1.53.46-2.1 1.07s-.85 1.33-.85 2.16c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.1-1.37-3.43m5.35 6.69c0-.04.01-.11.04-.2l1.63-5.77a.837.837 0 0 1 1.02-.56c.24.04.42.17.54.37s.15.42.08.67l-1.63 5.73c-.12.43-.4.64-.82.64c-.04 0-.07-.01-.11-.02c-.06-.02-.09-.03-.1-.03a.83.83 0 0 1-.49-.33a.9.9 0 0 1-.16-.5m2.62 2.81l2.44-8.77c.04-.19.14-.34.3-.44s.32-.15.49-.15q.135 0 .27.03c.22.06.38.19.49.39s.13.41.07.64l-2.43 8.78c-.04.17-.13.31-.29.43s-.32.18-.51.18c-.09 0-.18-.02-.25-.05c-.2-.05-.37-.18-.52-.39c-.11-.18-.13-.39-.06-.65m4.13-2.79c0-.04.01-.11.04-.23l1.63-5.77a.83.83 0 0 1 .3-.44c.15-.1.3-.15.46-.15c.08 0 .17.01.26.03c.21.06.36.16.46.31s.15.31.15.47c0 .03-.01.08-.02.14s-.02.1-.02.12l-1.63 5.73c-.04.19-.13.35-.28.46s-.32.17-.51.17l-.24-.05a.8.8 0 0 1-.46-.32a.9.9 0 0 1-.14-.47"/></svg></span>
<span class="wx wx-snow"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.95c0-1.16.35-2.18 1.06-3.08s1.62-1.48 2.74-1.76q.465-2.04 2.1-3.36c1.635-1.32 2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.66s1.37 1.04 1.81 1.8s.67 1.59.67 2.48c0 1.32-.46 2.47-1.39 3.42c-.92.96-2.05 1.46-3.38 1.5c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.38.9-2.23c0-.89-.32-1.65-.97-2.3s-1.42-.97-2.32-.97h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58c-.11-1.08-.58-1.99-1.39-2.72c-.82-.73-1.76-1.1-2.85-1.1c-1.1 0-2.05.37-2.86 1.11s-1.27 1.65-1.37 2.75l-.06.5c0 .12-.07.19-.2.19l-.53.07c-.83.07-1.53.41-2.1 1.04s-.85 1.35-.85 2.19c0 .85.3 1.59.9 2.23s1.33.97 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.04-2.47-.54-3.4-1.5c-.87-.96-1.33-2.11-1.33-3.43M11 21.02c0-.22.08-.42.24-.58s.35-.24.59-.24c.23 0 .43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25c-.23 0-.43-.08-.59-.25a.8.8 0 0 1-.24-.6m0 3.63q0-.36.24-.6c.16-.15.35-.23.58-.23s.43.08.59.23c.16.16.24.35.24.59s-.08.43-.24.59s-.35.23-.59.23a.84.84 0 0 1-.59-.23a.8.8 0 0 1-.23-.58m3.19-1.7c0-.23.08-.44.25-.62q.24-.24.57-.24c.23 0 .43.09.6.26s.26.37.26.6s-.08.43-.25.6s-.37.25-.61.25c-.23 0-.42-.08-.58-.25s-.24-.37-.24-.6m0-3.62c0-.23.08-.43.25-.6q.27-.24.57-.24c.24 0 .44.08.61.25a.8.8 0 0 1 .25.6c0 .23-.08.43-.25.59s-.37.24-.61.24c-.23 0-.42-.08-.58-.24a.85.85 0 0 1-.24-.6m0 7.28c0-.23.08-.43.25-.61q.24-.24.57-.24c.24 0 .44.08.61.25s.25.37.25.6s-.08.43-.25.59s-.37.24-.61.24a.824.824 0 0 1-.82-.83m3.22-5.59c0-.22.08-.41.25-.58s.37-.25.6-.25s.43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25s-.44-.08-.6-.25a.82.82 0 0 1-.25-.59m0 3.63c0-.22.08-.42.25-.6c.16-.15.36-.23.6-.23s.43.08.59.23s.23.35.23.59s-.08.43-.23.59c-.16.16-.35.23-.59.23q-.36 0-.6-.24a.76.76 0 0 1-.25-.57"/></svg></span>
<span class="wx wx-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.88c0 1.33.46 2.47 1.39 3.43s2.06 1.46 3.4 1.53c.11 0 .17-.06.17-.17v-1.34c0-.12-.06-.18-.17-.18c-.85-.04-1.57-.38-2.17-1.02s-.89-1.39-.89-2.25c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.04c.13 0 .2-.06.2-.18l.06-.53c.11-1.08.56-1.99 1.37-2.71c.81-.73 1.76-1.09 2.86-1.09c1.09 0 2.05.36 2.86 1.09s1.27 1.63 1.37 2.71l.07.57q0 .18.18.18h1.67c.88 0 1.63.32 2.27.96s.96 1.39.96 2.27q0 1.275-.9 2.22c-.9.945-1.32.98-2.16 1.05c-.11 0-.17.06-.17.18v1.34c0 .11.06.17.17.17c.88-.02 1.67-.26 2.4-.72s1.3-1.05 1.71-1.8c.42-.75.62-1.56.62-2.44c0-.71-.14-1.37-.41-1.96c.76-.94 1.13-2.03 1.13-3.28c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67a5 5 0 0 0-1.66-1.11c-.65-.28-1.33-.41-2.04-.41c-1.51 0-2.78.55-3.81 1.66c-.79-.43-1.7-.64-2.73-.64c-1.41 0-2.66.44-3.75 1.31S5.7 10.73 5.4 12.09c-1.12.26-2.05.83-2.77 1.72c-.71.89-1.07 1.92-1.07 3.07m5.41 6.7c0 .18.05.36.16.53c.11.18.26.29.45.36s.4.05.61-.06c.22-.11.36-.29.44-.55l.25-1.05c.07-.21.05-.41-.07-.62a.88.88 0 0 0-.51-.42c-.25-.06-.47-.03-.67.08s-.32.3-.37.53l-.28.99c0 .05-.01.12-.01.21m1.31-4.72c0 .38.21.64.64.79c.22.08.43.06.64-.05s.34-.29.41-.53l.24-1.03c.07-.21.05-.41-.07-.62a.82.82 0 0 0-.51-.42c-.24-.06-.47-.04-.67.08s-.32.29-.37.52l-.3 1.02c0 .08-.01.16-.01.24m1.22 7.89c0 .16.06.33.17.5s.28.29.49.36c.01 0 .04 0 .1.01s.11.01.15.01c.14 0 .26-.02.37-.07c.19-.08.33-.27.41-.58l.27-.99c.07-.23.05-.45-.07-.65a.85.85 0 0 0-.51-.4a.78.78 0 0 0-.65.07c-.2.12-.34.29-.4.51l-.28 1.02c-.04.09-.05.16-.05.21m.46-22.07c0 .25.08.46.25.62l.66.65q.51.51 1.17 0a.87.87 0 0 0 .24-.61c0-.23-.08-.43-.24-.61l-.63-.66a.8.8 0 0 0-.6-.24c-.23 0-.43.08-.6.25c-.17.16-.25.36-.25.6m.89 17.28c0 .17.05.34.16.51s.26.28.47.35c.23.07.44.05.64-.05c.19-.1.33-.29.4-.56l.24-1.01c.07-.23.05-.45-.06-.65a.85.85 0 0 0-1.18-.33c-.2.12-.33.3-.37.53l-.28 1.03c-.02.03-.02.09-.02.18m2.78 1.72c.02.38.23.65.63.83l.25.04c.16 0 .32-.05.47-.16s.26-.27.32-.5l.29-1.01a.84.84 0 0 0-.09-.66c-.12-.2-.3-.33-.53-.37c-.21-.07-.41-.05-.62.07s-.34.29-.41.51l-.27 1.02c-.01.02-.01.05-.02.08s-.01.06-.02.08s0 .05 0 .07m1.4-4.76q0 .24.15.48c.1.16.25.27.45.32l.25.03c.19 0 .37-.06.52-.18s.24-.28.28-.47l.27-.99c.07-.24.05-.45-.07-.65a.78.78 0 0 0-.51-.39a.8.8 0 0 0-.64.06c-.2.11-.33.28-.39.5l-.3 1.06c0 .08-.01.16-.01.23m.33-9.86q.99-.96 2.4-.96c.98 0 1.82.35 2.51 1.04s1.04 1.53 1.04 2.51c0 .56-.16 1.15-.47 1.76c-.96-.96-2.11-1.43-3.47-1.43h-.34a5.7 5.7 0 0 0-1.67-2.92m1.54-5.23a.82.82 0 0 0 .85.85a.82.82 0 0 0 .85-.85V1.81c0-.25-.08-.46-.24-.62S18 .95 17.75.95s-.45.08-.61.24s-.24.37-.24.62zm5.55 2.29c0 .25.08.45.23.61c.21.17.41.25.62.25c.19 0 .38-.08.59-.25l1.43-1.43q.24-.27.24-.63t-.24-.6c-.16-.16-.36-.24-.59-.24s-.43.08-.61.24L22.68 5.5c-.15.18-.23.38-.23.62m.79 11.83c0 .23.09.44.26.63l.62.64c.21.21.41.31.62.31c.19 0 .39-.1.58-.31c.18-.18.27-.39.26-.61a.87.87 0 0 0-.26-.6l-.65-.66a.78.78 0 0 0-.57-.24c-.24 0-.44.08-.61.25c-.16.16-.25.36-.25.59m1.47-6.31c0 .22.08.42.24.58s.36.24.58.24h2.04c.26 0 .47-.08.63-.23c.16-.16.24-.35.24-.59c0-.25-.08-.46-.25-.62a.86.86 0 0 0-.62-.24h-2.04c-.23 0-.43.08-.59.25c-.15.17-.23.38-.23.61"/></svg></span>
<span class="wx wx-snow-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.58 16.93c0 .86.21 1.67.64 2.41c.42.74 1 1.34 1.74 1.79c.73.45 1.54.69 2.4.71c.11 0 .17-.06.17-.17v-1.33c0-.12-.06-.19-.17-.19c-.85-.04-1.58-.38-2.18-1.02s-.9-1.37-.9-2.21c0-.82.28-1.54.85-2.16c.57-.61 1.26-.97 2.1-1.07l.53-.06c.12 0 .18-.06.18-.19l.08-.51c.11-1.09.56-2 1.36-2.73s1.75-1.09 2.85-1.09c1.09 0 2.04.36 2.85 1.09q1.23 1.095 1.38 2.7l.07.58c0 .11.06.17.17.17h1.61q1.35 0 2.31.96c.64.64.96 1.4.96 2.29c0 .84-.3 1.57-.9 2.21c-.6.63-1.33.97-2.17 1.02c-.12 0-.19.06-.19.19v1.33c0 .11.06.17.19.17c1.33-.04 2.45-.54 3.38-1.5s1.39-2.09 1.39-3.41c0-.76-.14-1.43-.43-2.03c.75-.93 1.15-2.03 1.15-3.28c0-.94-.23-1.81-.7-2.61s-1.11-1.44-1.91-1.91s-1.68-.7-2.62-.7c-1.54 0-2.83.58-3.87 1.73c-.81-.44-1.71-.66-2.69-.66c-1.41 0-2.65.44-3.74 1.31s-1.78 1.99-2.09 3.34c-1.12.28-2.03.86-2.74 1.75c-.71.9-1.06 1.92-1.06 3.08m6.34 4.05c0 .24.08.44.24.61s.35.25.59.25c.23 0 .43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24c-.23 0-.43.08-.59.24s-.24.36-.24.58m0 3.63q0 .315.24.57c.18.16.37.24.58.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23a.84.84 0 0 0-.59.23c-.14.15-.22.35-.22.59M9.97 4.68c0 .24.08.44.24.59l.66.66c.16.16.34.25.53.25c.21.03.41-.04.61-.22q.3-.27.3-.63c0-.24-.08-.46-.24-.64l-.64-.61a.73.73 0 0 0-.58-.25c-.25 0-.46.08-.63.25c-.17.16-.25.36-.25.6M11.1 22.9q0 .33.24.6c.16.16.36.24.58.24q.36 0 .6-.24c.24-.24.25-.36.25-.6c0-.23-.08-.43-.25-.6s-.37-.25-.6-.25s-.42.08-.58.25s-.24.37-.24.6m0-3.6c0 .23.08.42.24.58s.36.24.58.24q.36 0 .6-.24c.17-.16.25-.35.25-.59c0-.23-.08-.43-.25-.59s-.37-.24-.6-.24s-.42.08-.58.24s-.24.37-.24.6m0 7.26q0 .33.24.57c.17.17.36.25.58.25c.24 0 .44-.08.6-.23c.17-.16.25-.35.25-.59s-.08-.44-.25-.6a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25q-.24.255-.24.6m3.22-5.58c0 .24.08.44.24.61s.36.25.59.25s.43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24s-.43.08-.59.24s-.24.36-.24.58m0 3.63c0 .21.08.4.23.57q.27.24.6.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23q-.36 0-.6.24c-.14.15-.22.35-.22.58m.98-15.55c.69-.66 1.51-.99 2.47-.99c.97 0 1.8.35 2.48 1.04c.69.69 1.03 1.53 1.03 2.49c0 .62-.17 1.24-.51 1.84c-.95-.96-2.11-1.44-3.47-1.44h-.32q-.45-1.755-1.68-2.94m1.6-5.22c0 .23.08.43.25.58s.37.23.61.23s.43-.08.59-.23c.16-.16.23-.35.23-.58V1.8c0-.24-.08-.44-.24-.61S18 .94 17.77.94s-.43.09-.6.26s-.26.37-.26.6v2.04zm5.52 2.27c0 .23.08.43.25.59c.15.16.34.24.56.26s.43-.07.62-.26l1.43-1.43c.18-.18.26-.38.26-.61c0-.24-.09-.44-.26-.61a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25l-1.43 1.46c-.17.16-.25.36-.25.6m.8 11.8c0 .25.08.46.24.62l.64.63c.24.16.46.24.64.24c.21 0 .39-.09.56-.26s.25-.38.25-.61s-.09-.42-.26-.58l-.62-.65c-.18-.16-.38-.24-.61-.24s-.43.08-.59.25c-.17.16-.25.36-.25.6m1.45-6.31c0 .24.09.43.26.59c.17.18.38.27.62.27h2.02c.23 0 .43-.08.6-.25s.25-.37.25-.61s-.08-.44-.25-.6s-.37-.25-.6-.25h-2.02c-.24 0-.44.08-.62.25s-.26.37-.26.6"/></svg></span>
<span class="wx wx-thunder"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.63 16.91q0 1.665.99 2.97c.99 1.305 1.52 1.47 2.58 1.79l-.66 1.68c-.03.14.02.22.14.22h2.13l-.98 4.3h.28l3.92-5.75c.04-.04.04-.09.01-.14s-.08-.07-.15-.07h-2.18l2.48-4.64c.07-.14.02-.22-.14-.22h-2.94c-.09 0-.17.05-.23.15l-1.07 2.87c-.71-.18-1.3-.57-1.77-1.16s-.7-1.26-.7-2.01c0-.83.28-1.55.85-2.17c.57-.61 1.27-.97 2.1-1.07l.53-.07c.13 0 .2-.06.2-.18l.07-.51c.11-1.08.56-1.99 1.37-2.72s1.76-1.1 2.85-1.1s2.04.37 2.85 1.1c.82.73 1.28 1.64 1.4 2.72l.07.58c0 .11.06.17.18.17h1.6c.91 0 1.68.32 2.32.95s.97 1.4.97 2.28c0 .85-.3 1.59-.89 2.21s-1.33.97-2.2 1.04c-.13 0-.2.06-.2.18v1.37c0 .11.07.17.2.17c1.33-.04 2.46-.55 3.39-1.51s1.39-2.11 1.39-3.45c0-.9-.22-1.73-.67-2.49a4.9 4.9 0 0 0-1.81-1.8c-.77-.44-1.6-.66-2.5-.66h-.31c-.33-1.33-1.04-2.42-2.11-3.26s-2.3-1.27-3.68-1.27c-1.41 0-2.67.44-3.76 1.31s-1.79 1.99-2.1 3.36c-1.11.26-2.02.83-2.74 1.73s-1.08 1.95-1.08 3.1m8.14 9.71c0 .39.19.65.58.77c.01 0 .05 0 .11.01s.11.01.14.01c.17 0 .33-.05.49-.15s.27-.26.32-.48l2.25-8.69c.06-.24.04-.45-.07-.65a.83.83 0 0 0-.5-.39l-.26-.03c-.16 0-.32.05-.47.15a.74.74 0 0 0-.31.45l-2.26 8.72c-.01.1-.02.19-.02.28m4.16-3.06c0 .13.03.26.1.38c.14.22.31.37.51.44c.11.03.21.05.3.05s.2-.02.32-.08q.315-.135.42-.57l1.44-5.67c.03-.14.05-.23.05-.27c0-.15-.05-.3-.16-.45s-.26-.26-.46-.32l-.26-.03c-.17 0-.33.05-.47.15a.82.82 0 0 0-.3.45l-1.46 5.7c0 .02 0 .05-.01.11c-.02.05-.02.08-.02.11"/></svg></span>
  </span>
  <p class="comp-temp roman">{{high}}</p>
  </div>
  <div class="comp-wet">
  <span class="comp-drop" aria-hidden="true"><svg viewBox="0 0 40 40"><path fill="currentColor" d="M20 5c5 9 11 13 11 20a11 11 0 1 1-22 0c0-7 6-11 11-20z"/></svg></span>
  <p class="comp-rain sans">{{rain}}</p>
  </div>
      </div>
      <span class="one-rule"></span>
      <div class="cast-strip">
<div class="cast-col">
      <p class="k sans">{{forecast.1.weekday}}</p>
      <div class="cast-now">
        <span class="comp-cloud" data-condition="{{forecast.1.condition}}">
          <span class="wx wx-clear"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.37 14.62c0-.24.08-.45.25-.62c.17-.16.38-.24.6-.24h2.04c.23 0 .42.08.58.25c.15.17.23.37.23.61s-.07.44-.22.61s-.35.25-.58.25H5.23c-.23 0-.43-.08-.6-.25a.83.83 0 0 1-.26-.61m2.86 6.93c0-.23.08-.43.23-.61l1.47-1.43c.15-.16.35-.23.59-.23s.44.08.6.23s.24.34.24.57c0 .24-.08.46-.24.64L8.7 22.14q-.615.48-1.23 0a.8.8 0 0 1-.24-.59m0-13.84c0-.23.08-.43.23-.61c.2-.17.41-.25.64-.25c.22 0 .42.08.59.24l1.43 1.47c.16.15.24.35.24.59q0 .36-.24.6c-.24.24-.36.24-.6.24s-.44-.08-.59-.24L7.47 8.32a.84.84 0 0 1-.24-.61m2.55 6.91c0-.93.23-1.8.7-2.6s1.1-1.44 1.91-1.91s1.67-.7 2.6-.7c.7 0 1.37.14 2.02.42c.64.28 1.2.65 1.66 1.12c.47.47.84 1.02 1.11 1.66s.41 1.32.41 2.02c0 .94-.23 1.81-.7 2.61s-1.1 1.43-1.9 1.9s-1.67.7-2.61.7s-1.81-.23-2.61-.7s-1.43-1.1-1.9-1.9c-.45-.81-.69-1.68-.69-2.62m1.7 0c0 .98.34 1.81 1.03 2.5c.68.69 1.51 1.04 2.49 1.04s1.81-.35 2.5-1.04s1.04-1.52 1.04-2.5c0-.96-.35-1.78-1.04-2.47c-.69-.68-1.52-1.02-2.5-1.02c-.97 0-1.8.34-2.48 1.02c-.7.69-1.04 1.51-1.04 2.47m2.66 7.78c0-.24.08-.44.25-.6s.37-.24.6-.24c.24 0 .45.08.61.24s.24.36.24.6v1.99c0 .24-.08.45-.25.62s-.37.25-.6.25s-.44-.08-.6-.25a.85.85 0 0 1-.25-.62zm0-15.5V4.86c0-.23.08-.43.25-.6S14.76 4 15 4s.43.08.6.25s.25.37.25.6V6.9c0 .23-.08.42-.25.58s-.37.23-.6.23s-.44-.08-.6-.23s-.26-.35-.26-.58m5.52 13.18c0-.23.08-.42.23-.56c.15-.16.34-.23.56-.23c.24 0 .44.08.6.23l1.46 1.43c.16.17.24.38.24.61s-.08.43-.24.59q-.6.465-1.2 0l-1.42-1.42a.97.97 0 0 1-.23-.65m0-10.92c0-.25.08-.45.23-.59l1.42-1.47a.84.84 0 0 1 .59-.24c.24 0 .44.08.6.25c.17.17.25.37.25.6c0 .25-.08.46-.24.62l-1.46 1.43q-.27.24-.6.24c-.23 0-.41-.08-.56-.24s-.23-.36-.23-.6m2.26 5.46c0-.24.08-.44.24-.62q.24-.24.57-.24h2.02c.23 0 .43.09.6.26s.26.37.26.6s-.09.43-.26.6s-.37.25-.6.25h-2.02c-.23 0-.43-.08-.58-.25s-.23-.36-.23-.6"/></svg></span>
<span class="wx wx-mainly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.09 13.43c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.7c-.29 0-.53.09-.72.28c-.19.17-.28.41-.28.71m1.77 6.18c0 .97.35 1.81 1.06 2.52s1.54 1.06 2.51 1.06h6.86q1.455 0 2.49-1.05c.69-.7 1.04-1.54 1.04-2.53q0-.72-.21-1.23c.83-.53 1.49-1.24 1.97-2.12s.73-1.83.73-2.84c0-.81-.16-1.59-.48-2.33a6.1 6.1 0 0 0-1.28-1.91a6.1 6.1 0 0 0-1.91-1.28c-.74-.32-1.51-.48-2.32-.48c-1.09 0-2.1.27-3.02.81s-1.65 1.27-2.18 2.18c-.53.92-.79 1.92-.79 3.01v.34q-1.5.855-1.98 2.49c-.76.24-1.36.66-1.81 1.27a3.44 3.44 0 0 0-.68 2.09M6.42 5.45c0 .28.09.51.26.67l1.61 1.69q.705.54 1.41 0c.19-.19.28-.42.28-.7c0-.27-.09-.5-.28-.7L8.05 4.76c-.21-.19-.45-.29-.7-.29c-.28 0-.51.09-.68.28s-.25.42-.25.7m.42 14.16c0-.42.13-.78.4-1.08q.405-.45 1.02-.51l.62-.08c.13 0 .2-.08.2-.23l.09-.56c.07-.58.31-1.06.73-1.44c.42-.39.91-.58 1.48-.58c.58 0 1.09.19 1.51.58q.645.585.75 1.44l.08.65c.06.15.14.23.24.23h1.32c.43 0 .8.16 1.12.47s.47.68.47 1.12c0 .45-.16.83-.47 1.15s-.69.48-1.12.48H8.43c-.45 0-.83-.16-1.13-.48c-.31-.32-.46-.71-.46-1.16m4.42-6.39c.07-1.09.49-2.01 1.27-2.76c.77-.74 1.71-1.12 2.79-1.12c1.11 0 2.06.4 2.84 1.19s1.17 1.76 1.17 2.89q0 1.05-.51 1.95c-.34.6-.8 1.08-1.38 1.45c-.59-.49-1.27-.73-2.03-.73c-.29-.88-.81-1.57-1.54-2.09s-1.56-.78-2.48-.78zm3.09-8.75c0 .27.1.51.29.7s.42.29.69.29c.28 0 .51-.1.7-.29a.95.95 0 0 0 .29-.7V2.13c0-.26-.1-.48-.29-.66a.97.97 0 0 0-.7-.27q-.405 0-.69.27c-.19.18-.29.4-.29.66zm6.32 15.23c0 .27.09.5.27.7l1.64 1.62q.63.63 1.41 0c.18-.17.26-.39.26-.68c0-.27-.09-.49-.26-.67L22.3 19a.95.95 0 0 0-.68-.25c-.28 0-.5.09-.68.27s-.27.41-.27.68m0-12.61q0 .42.27.72c.18.18.41.27.68.27s.5-.09.68-.27l1.69-1.69c.18-.17.26-.39.26-.67s-.1-.51-.29-.69s-.42-.28-.7-.28c-.26 0-.49.1-.68.29L20.94 6.4q-.27.27-.27.69m2.58 6.34c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.69c-.29 0-.53.09-.72.28c-.19.17-.29.41-.29.71"/></svg></span>
<span class="wx wx-partly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.9q0 1.35.66 2.49c.66 1.14 1.04 1.36 1.8 1.8s1.58.66 2.47.66h10.83c.89 0 1.72-.22 2.48-.66s1.37-1.04 1.81-1.8s.67-1.59.67-2.49c0-.66-.14-1.33-.42-2c.76-.92 1.14-2.03 1.14-3.3c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67s-1.02-.85-1.67-1.12c-.65-.28-1.33-.41-2.04-.41c-1.48 0-2.77.58-3.88 1.74q-1.155-.66-2.7-.66c-1.41 0-2.65.44-3.73 1.31a5.8 5.8 0 0 0-2.08 3.35c-1.12.26-2.03.83-2.74 1.73s-1.07 1.92-1.07 3.07m1.71 0c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.03c.12 0 .19-.06.19-.18l.07-.54c.14-1.08.61-1.99 1.41-2.71c.8-.73 1.74-1.09 2.81-1.09c1.1 0 2.06.37 2.87 1.1a4 4 0 0 1 1.37 2.71l.07.58c.02.11.09.17.21.17h1.61q1.32 0 2.28.96c.64.64.96 1.39.96 2.27c0 .91-.32 1.68-.95 2.32s-1.4.96-2.28.96H6.49c-.88 0-1.63-.32-2.27-.97c-.63-.65-.95-1.42-.95-2.32m6.7-12.27q0 .36.24.63l.66.64c.25.19.46.27.64.25c.21 0 .39-.09.55-.26s.24-.38.24-.62s-.09-.44-.26-.59l-.59-.66a.9.9 0 0 0-.61-.24c-.24 0-.45.08-.62.25c-.17.16-.25.36-.25.6m5.34 4.43c.69-.67 1.51-1 2.45-1c.99 0 1.83.34 2.52 1.03s1.04 1.52 1.04 2.51c0 .62-.17 1.24-.51 1.84c-.97-.96-2.13-1.44-3.49-1.44H17c-.25-1.09-.81-2.07-1.69-2.94m1.63-5.28c0 .26.08.46.23.62s.35.23.59.23c.26 0 .46-.08.62-.23c.16-.16.23-.36.23-.62V1.73c0-.24-.08-.43-.24-.59s-.36-.23-.61-.23c-.24 0-.43.08-.59.23s-.23.35-.23.59zm5.52 2.29c0 .26.07.46.22.62c.21.16.42.24.62.24c.18 0 .38-.08.59-.24l1.43-1.43c.16-.18.24-.39.24-.64q0-.36-.24-.6a.8.8 0 0 0-.59-.24c-.24 0-.43.08-.58.24l-1.47 1.43c-.15.19-.22.39-.22.62m.79 11.84c0 .24.08.45.25.63l.65.63c.15.16.34.24.58.24s.44-.08.6-.25a.86.86 0 0 0 .24-.62c0-.22-.08-.42-.24-.58l-.65-.65a.78.78 0 0 0-.57-.24q-.36 0-.6.24c-.17.16-.26.36-.26.6m1.47-6.31c0 .23.09.42.26.58c.16.16.37.24.61.24h2.04c.23 0 .42-.08.58-.23s.23-.35.23-.59s-.08-.44-.23-.6s-.35-.25-.58-.25h-2.04c-.24 0-.44.08-.61.25a.8.8 0 0 0-.26.6"/></svg></span>
<span class="wx wx-overcast"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.89 17.6c0-.99.31-1.88.93-2.65s1.41-1.27 2.38-1.49c.26-1.17.85-2.14 1.78-2.88c.93-.75 2-1.12 3.22-1.12c1.18 0 2.24.36 3.16 1.09c.93.73 1.53 1.66 1.8 2.8h.27c1.18 0 2.18.41 3.01 1.24s1.25 1.83 1.25 3c0 1.18-.42 2.18-1.25 3.01s-1.83 1.25-3.01 1.25H8.16c-.58 0-1.13-.11-1.65-.34s-.99-.51-1.37-.89s-.68-.84-.91-1.36s-.34-1.09-.34-1.66m1.45 0c0 .76.28 1.42.82 1.96s1.21.82 1.99.82h9.28c.77 0 1.44-.27 1.99-.82s.83-1.2.83-1.96s-.27-1.42-.83-1.96c-.55-.54-1.21-.82-1.99-.82h-1.39q-.15 0-.15-.15l-.07-.49c-.1-.94-.5-1.73-1.19-2.35s-1.51-.93-2.45-.93s-1.76.31-2.46.94c-.7.62-1.09 1.41-1.18 2.34l-.07.42c0 .1-.05.15-.16.15l-.45.07c-.72.06-1.32.36-1.81.89c-.46.53-.71 1.16-.71 1.89m8.85-8.72c-.1.09-.08.16.07.21c.43.19.79.37 1.08.55c.11.03.19.02.22-.03c.61-.57 1.31-.86 2.12-.86s1.5.27 2.1.81c.59.54.92 1.21.99 2l.09.64h1.42c.65 0 1.21.23 1.68.7s.7 1.02.7 1.66c0 .6-.21 1.12-.62 1.57s-.92.7-1.53.77c-.1 0-.15.05-.15.16v1.13c0 .11.05.16.15.16c1.01-.06 1.86-.46 2.55-1.19s1.04-1.6 1.04-2.6c0-1.06-.37-1.96-1.12-2.7c-.75-.75-1.65-1.12-2.7-1.12h-.15c-.26-1-.81-1.82-1.65-2.47c-.83-.65-1.77-.97-2.8-.97c-1.4-.01-2.57.52-3.49 1.58"/></svg></span>
<span class="wx wx-fog"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M2.62 21.05c0-.24.08-.45.25-.61q.255-.24.63-.24h18.67a.82.82 0 0 1 .85.85c0 .23-.08.43-.25.58c-.17.16-.37.23-.6.23H3.5c-.25 0-.46-.08-.63-.23a.76.76 0 0 1-.25-.58m2.62-3.14c0-.24.09-.44.26-.6c.15-.15.35-.23.59-.23h18.67c.23 0 .42.08.58.24s.23.35.23.59s-.08.44-.23.6c-.16.17-.35.25-.58.25H6.09c-.24 0-.44-.08-.6-.25a.82.82 0 0 1-.25-.6m.13-2.39c0 .09.05.13.15.13h1.43c.06 0 .13-.05.2-.16c.24-.52.59-.94 1.06-1.27s.99-.52 1.55-.56l.55-.07c.11 0 .17-.06.17-.18l.07-.5c.11-1.08.56-1.98 1.37-2.7q1.215-1.08 2.85-1.08c1.08 0 2.02.36 2.83 1.07c.8.71 1.26 1.61 1.37 2.68l.08.57c0 .11.07.17.2.17h1.59c.64 0 1.23.17 1.76.52s.92.8 1.18 1.37c.07.11.14.16.21.16h1.43c.12 0 .17-.07.14-.23c-.29-1.02-.88-1.86-1.74-2.51c-.87-.65-1.86-.97-2.97-.97h-.32q-.495-1.995-2.1-3.27c-1.605-1.275-2.28-1.27-3.65-1.27c-1.4 0-2.64.44-3.73 1.32s-1.78 2-2.09 3.36c-.85.2-1.6.6-2.24 1.21s-1.09 1.33-1.34 2.18v-.04c-.01 0-.01.03-.01.07m1.61 8.59c0-.24.09-.43.26-.59c.15-.15.35-.23.6-.23h18.68c.24 0 .44.08.6.23c.17.16.25.35.25.58c0 .24-.08.44-.25.61s-.37.25-.6.25H7.84c-.23 0-.43-.09-.6-.26a.77.77 0 0 1-.26-.59"/></svg></span>
<span class="wx wx-drizzle"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.01-2.48 2.1-3.35s2.35-1.31 3.76-1.31c1.38 0 2.6.43 3.68 1.27A5.88 5.88 0 0 1 20.1 12h.31c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47q0 2.01-1.38 3.45c-1.38 1.44-2.05 1.47-3.38 1.51c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.86-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.32-1.62-.98-2.26q-.975-.96-2.31-.96h-1.6c-.12 0-.19-.06-.19-.17l-.07-.58a4.1 4.1 0 0 0-1.38-2.71c-.82-.73-1.77-1.1-2.85-1.1c-1.09 0-2.05.36-2.86 1.09s-1.27 1.63-1.38 2.71l-.06.54c0 .12-.07.18-.2.18l-.53.03c-.82.04-1.51.37-2.09 1s-.86 1.37-.86 2.22c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.08-1.37-3.41m5.93.88c0-.24.12-.57.37-.99c.24-.42.47-.75.68-1.01c.21-.24.34-.38.38-.42l.36.4c.26.28.5.61.72 1.02c.22.4.33.74.33 1c0 .39-.13.72-.4.98s-.6.39-1 .39c-.39 0-.73-.13-1.01-.4c-.29-.26-.43-.59-.43-.97m2.98 3.99c0-.28.08-.59.24-.96s.35-.7.59-1.02c.18-.26.4-.54.67-.84c.26-.3.46-.52.6-.65c.07-.06.15-.14.24-.23l.24.23c.38.33.8.82 1.27 1.46c.24.33.43.68.59 1.04s.23.68.23.97c0 .64-.23 1.19-.68 1.65s-1.01.68-1.66.68c-.64 0-1.19-.23-1.65-.67c-.46-.46-.68-1.01-.68-1.66m1.47-6.66c0-.42.32-.95.97-1.6l.24.25c.18.21.33.45.48.71c.14.26.22.47.22.64c0 .26-.09.48-.28.66c-.18.18-.4.28-.66.28c-.27 0-.5-.09-.69-.28a.87.87 0 0 1-.28-.66"/></svg></span>
<span class="wx wx-rain"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.02-2.48 2.11-3.36s2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47c0 .88-.21 1.69-.63 2.44s-1 1.35-1.73 1.8s-1.53.69-2.4.71c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.33-1.62-.98-2.26s-1.42-.96-2.31-.96h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58a4.08 4.08 0 0 0-1.39-2.71c-.82-.73-1.76-1.09-2.85-1.09s-2.05.36-2.85 1.09a4.02 4.02 0 0 0-1.36 2.71l-.07.53c0 .12-.07.19-.2.19l-.53.03c-.83.1-1.53.46-2.1 1.07s-.85 1.33-.85 2.16c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.1-1.37-3.43m5.35 6.69c0-.04.01-.11.04-.2l1.63-5.77a.837.837 0 0 1 1.02-.56c.24.04.42.17.54.37s.15.42.08.67l-1.63 5.73c-.12.43-.4.64-.82.64c-.04 0-.07-.01-.11-.02c-.06-.02-.09-.03-.1-.03a.83.83 0 0 1-.49-.33a.9.9 0 0 1-.16-.5m2.62 2.81l2.44-8.77c.04-.19.14-.34.3-.44s.32-.15.49-.15q.135 0 .27.03c.22.06.38.19.49.39s.13.41.07.64l-2.43 8.78c-.04.17-.13.31-.29.43s-.32.18-.51.18c-.09 0-.18-.02-.25-.05c-.2-.05-.37-.18-.52-.39c-.11-.18-.13-.39-.06-.65m4.13-2.79c0-.04.01-.11.04-.23l1.63-5.77a.83.83 0 0 1 .3-.44c.15-.1.3-.15.46-.15c.08 0 .17.01.26.03c.21.06.36.16.46.31s.15.31.15.47c0 .03-.01.08-.02.14s-.02.1-.02.12l-1.63 5.73c-.04.19-.13.35-.28.46s-.32.17-.51.17l-.24-.05a.8.8 0 0 1-.46-.32a.9.9 0 0 1-.14-.47"/></svg></span>
<span class="wx wx-snow"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.95c0-1.16.35-2.18 1.06-3.08s1.62-1.48 2.74-1.76q.465-2.04 2.1-3.36c1.635-1.32 2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.66s1.37 1.04 1.81 1.8s.67 1.59.67 2.48c0 1.32-.46 2.47-1.39 3.42c-.92.96-2.05 1.46-3.38 1.5c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.38.9-2.23c0-.89-.32-1.65-.97-2.3s-1.42-.97-2.32-.97h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58c-.11-1.08-.58-1.99-1.39-2.72c-.82-.73-1.76-1.1-2.85-1.1c-1.1 0-2.05.37-2.86 1.11s-1.27 1.65-1.37 2.75l-.06.5c0 .12-.07.19-.2.19l-.53.07c-.83.07-1.53.41-2.1 1.04s-.85 1.35-.85 2.19c0 .85.3 1.59.9 2.23s1.33.97 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.04-2.47-.54-3.4-1.5c-.87-.96-1.33-2.11-1.33-3.43M11 21.02c0-.22.08-.42.24-.58s.35-.24.59-.24c.23 0 .43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25c-.23 0-.43-.08-.59-.25a.8.8 0 0 1-.24-.6m0 3.63q0-.36.24-.6c.16-.15.35-.23.58-.23s.43.08.59.23c.16.16.24.35.24.59s-.08.43-.24.59s-.35.23-.59.23a.84.84 0 0 1-.59-.23a.8.8 0 0 1-.23-.58m3.19-1.7c0-.23.08-.44.25-.62q.24-.24.57-.24c.23 0 .43.09.6.26s.26.37.26.6s-.08.43-.25.6s-.37.25-.61.25c-.23 0-.42-.08-.58-.25s-.24-.37-.24-.6m0-3.62c0-.23.08-.43.25-.6q.27-.24.57-.24c.24 0 .44.08.61.25a.8.8 0 0 1 .25.6c0 .23-.08.43-.25.59s-.37.24-.61.24c-.23 0-.42-.08-.58-.24a.85.85 0 0 1-.24-.6m0 7.28c0-.23.08-.43.25-.61q.24-.24.57-.24c.24 0 .44.08.61.25s.25.37.25.6s-.08.43-.25.59s-.37.24-.61.24a.824.824 0 0 1-.82-.83m3.22-5.59c0-.22.08-.41.25-.58s.37-.25.6-.25s.43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25s-.44-.08-.6-.25a.82.82 0 0 1-.25-.59m0 3.63c0-.22.08-.42.25-.6c.16-.15.36-.23.6-.23s.43.08.59.23s.23.35.23.59s-.08.43-.23.59c-.16.16-.35.23-.59.23q-.36 0-.6-.24a.76.76 0 0 1-.25-.57"/></svg></span>
<span class="wx wx-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.88c0 1.33.46 2.47 1.39 3.43s2.06 1.46 3.4 1.53c.11 0 .17-.06.17-.17v-1.34c0-.12-.06-.18-.17-.18c-.85-.04-1.57-.38-2.17-1.02s-.89-1.39-.89-2.25c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.04c.13 0 .2-.06.2-.18l.06-.53c.11-1.08.56-1.99 1.37-2.71c.81-.73 1.76-1.09 2.86-1.09c1.09 0 2.05.36 2.86 1.09s1.27 1.63 1.37 2.71l.07.57q0 .18.18.18h1.67c.88 0 1.63.32 2.27.96s.96 1.39.96 2.27q0 1.275-.9 2.22c-.9.945-1.32.98-2.16 1.05c-.11 0-.17.06-.17.18v1.34c0 .11.06.17.17.17c.88-.02 1.67-.26 2.4-.72s1.3-1.05 1.71-1.8c.42-.75.62-1.56.62-2.44c0-.71-.14-1.37-.41-1.96c.76-.94 1.13-2.03 1.13-3.28c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67a5 5 0 0 0-1.66-1.11c-.65-.28-1.33-.41-2.04-.41c-1.51 0-2.78.55-3.81 1.66c-.79-.43-1.7-.64-2.73-.64c-1.41 0-2.66.44-3.75 1.31S5.7 10.73 5.4 12.09c-1.12.26-2.05.83-2.77 1.72c-.71.89-1.07 1.92-1.07 3.07m5.41 6.7c0 .18.05.36.16.53c.11.18.26.29.45.36s.4.05.61-.06c.22-.11.36-.29.44-.55l.25-1.05c.07-.21.05-.41-.07-.62a.88.88 0 0 0-.51-.42c-.25-.06-.47-.03-.67.08s-.32.3-.37.53l-.28.99c0 .05-.01.12-.01.21m1.31-4.72c0 .38.21.64.64.79c.22.08.43.06.64-.05s.34-.29.41-.53l.24-1.03c.07-.21.05-.41-.07-.62a.82.82 0 0 0-.51-.42c-.24-.06-.47-.04-.67.08s-.32.29-.37.52l-.3 1.02c0 .08-.01.16-.01.24m1.22 7.89c0 .16.06.33.17.5s.28.29.49.36c.01 0 .04 0 .1.01s.11.01.15.01c.14 0 .26-.02.37-.07c.19-.08.33-.27.41-.58l.27-.99c.07-.23.05-.45-.07-.65a.85.85 0 0 0-.51-.4a.78.78 0 0 0-.65.07c-.2.12-.34.29-.4.51l-.28 1.02c-.04.09-.05.16-.05.21m.46-22.07c0 .25.08.46.25.62l.66.65q.51.51 1.17 0a.87.87 0 0 0 .24-.61c0-.23-.08-.43-.24-.61l-.63-.66a.8.8 0 0 0-.6-.24c-.23 0-.43.08-.6.25c-.17.16-.25.36-.25.6m.89 17.28c0 .17.05.34.16.51s.26.28.47.35c.23.07.44.05.64-.05c.19-.1.33-.29.4-.56l.24-1.01c.07-.23.05-.45-.06-.65a.85.85 0 0 0-1.18-.33c-.2.12-.33.3-.37.53l-.28 1.03c-.02.03-.02.09-.02.18m2.78 1.72c.02.38.23.65.63.83l.25.04c.16 0 .32-.05.47-.16s.26-.27.32-.5l.29-1.01a.84.84 0 0 0-.09-.66c-.12-.2-.3-.33-.53-.37c-.21-.07-.41-.05-.62.07s-.34.29-.41.51l-.27 1.02c-.01.02-.01.05-.02.08s-.01.06-.02.08s0 .05 0 .07m1.4-4.76q0 .24.15.48c.1.16.25.27.45.32l.25.03c.19 0 .37-.06.52-.18s.24-.28.28-.47l.27-.99c.07-.24.05-.45-.07-.65a.78.78 0 0 0-.51-.39a.8.8 0 0 0-.64.06c-.2.11-.33.28-.39.5l-.3 1.06c0 .08-.01.16-.01.23m.33-9.86q.99-.96 2.4-.96c.98 0 1.82.35 2.51 1.04s1.04 1.53 1.04 2.51c0 .56-.16 1.15-.47 1.76c-.96-.96-2.11-1.43-3.47-1.43h-.34a5.7 5.7 0 0 0-1.67-2.92m1.54-5.23a.82.82 0 0 0 .85.85a.82.82 0 0 0 .85-.85V1.81c0-.25-.08-.46-.24-.62S18 .95 17.75.95s-.45.08-.61.24s-.24.37-.24.62zm5.55 2.29c0 .25.08.45.23.61c.21.17.41.25.62.25c.19 0 .38-.08.59-.25l1.43-1.43q.24-.27.24-.63t-.24-.6c-.16-.16-.36-.24-.59-.24s-.43.08-.61.24L22.68 5.5c-.15.18-.23.38-.23.62m.79 11.83c0 .23.09.44.26.63l.62.64c.21.21.41.31.62.31c.19 0 .39-.1.58-.31c.18-.18.27-.39.26-.61a.87.87 0 0 0-.26-.6l-.65-.66a.78.78 0 0 0-.57-.24c-.24 0-.44.08-.61.25c-.16.16-.25.36-.25.59m1.47-6.31c0 .22.08.42.24.58s.36.24.58.24h2.04c.26 0 .47-.08.63-.23c.16-.16.24-.35.24-.59c0-.25-.08-.46-.25-.62a.86.86 0 0 0-.62-.24h-2.04c-.23 0-.43.08-.59.25c-.15.17-.23.38-.23.61"/></svg></span>
<span class="wx wx-snow-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.58 16.93c0 .86.21 1.67.64 2.41c.42.74 1 1.34 1.74 1.79c.73.45 1.54.69 2.4.71c.11 0 .17-.06.17-.17v-1.33c0-.12-.06-.19-.17-.19c-.85-.04-1.58-.38-2.18-1.02s-.9-1.37-.9-2.21c0-.82.28-1.54.85-2.16c.57-.61 1.26-.97 2.1-1.07l.53-.06c.12 0 .18-.06.18-.19l.08-.51c.11-1.09.56-2 1.36-2.73s1.75-1.09 2.85-1.09c1.09 0 2.04.36 2.85 1.09q1.23 1.095 1.38 2.7l.07.58c0 .11.06.17.17.17h1.61q1.35 0 2.31.96c.64.64.96 1.4.96 2.29c0 .84-.3 1.57-.9 2.21c-.6.63-1.33.97-2.17 1.02c-.12 0-.19.06-.19.19v1.33c0 .11.06.17.19.17c1.33-.04 2.45-.54 3.38-1.5s1.39-2.09 1.39-3.41c0-.76-.14-1.43-.43-2.03c.75-.93 1.15-2.03 1.15-3.28c0-.94-.23-1.81-.7-2.61s-1.11-1.44-1.91-1.91s-1.68-.7-2.62-.7c-1.54 0-2.83.58-3.87 1.73c-.81-.44-1.71-.66-2.69-.66c-1.41 0-2.65.44-3.74 1.31s-1.78 1.99-2.09 3.34c-1.12.28-2.03.86-2.74 1.75c-.71.9-1.06 1.92-1.06 3.08m6.34 4.05c0 .24.08.44.24.61s.35.25.59.25c.23 0 .43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24c-.23 0-.43.08-.59.24s-.24.36-.24.58m0 3.63q0 .315.24.57c.18.16.37.24.58.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23a.84.84 0 0 0-.59.23c-.14.15-.22.35-.22.59M9.97 4.68c0 .24.08.44.24.59l.66.66c.16.16.34.25.53.25c.21.03.41-.04.61-.22q.3-.27.3-.63c0-.24-.08-.46-.24-.64l-.64-.61a.73.73 0 0 0-.58-.25c-.25 0-.46.08-.63.25c-.17.16-.25.36-.25.6M11.1 22.9q0 .33.24.6c.16.16.36.24.58.24q.36 0 .6-.24c.24-.24.25-.36.25-.6c0-.23-.08-.43-.25-.6s-.37-.25-.6-.25s-.42.08-.58.25s-.24.37-.24.6m0-3.6c0 .23.08.42.24.58s.36.24.58.24q.36 0 .6-.24c.17-.16.25-.35.25-.59c0-.23-.08-.43-.25-.59s-.37-.24-.6-.24s-.42.08-.58.24s-.24.37-.24.6m0 7.26q0 .33.24.57c.17.17.36.25.58.25c.24 0 .44-.08.6-.23c.17-.16.25-.35.25-.59s-.08-.44-.25-.6a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25q-.24.255-.24.6m3.22-5.58c0 .24.08.44.24.61s.36.25.59.25s.43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24s-.43.08-.59.24s-.24.36-.24.58m0 3.63c0 .21.08.4.23.57q.27.24.6.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23q-.36 0-.6.24c-.14.15-.22.35-.22.58m.98-15.55c.69-.66 1.51-.99 2.47-.99c.97 0 1.8.35 2.48 1.04c.69.69 1.03 1.53 1.03 2.49c0 .62-.17 1.24-.51 1.84c-.95-.96-2.11-1.44-3.47-1.44h-.32q-.45-1.755-1.68-2.94m1.6-5.22c0 .23.08.43.25.58s.37.23.61.23s.43-.08.59-.23c.16-.16.23-.35.23-.58V1.8c0-.24-.08-.44-.24-.61S18 .94 17.77.94s-.43.09-.6.26s-.26.37-.26.6v2.04zm5.52 2.27c0 .23.08.43.25.59c.15.16.34.24.56.26s.43-.07.62-.26l1.43-1.43c.18-.18.26-.38.26-.61c0-.24-.09-.44-.26-.61a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25l-1.43 1.46c-.17.16-.25.36-.25.6m.8 11.8c0 .25.08.46.24.62l.64.63c.24.16.46.24.64.24c.21 0 .39-.09.56-.26s.25-.38.25-.61s-.09-.42-.26-.58l-.62-.65c-.18-.16-.38-.24-.61-.24s-.43.08-.59.25c-.17.16-.25.36-.25.6m1.45-6.31c0 .24.09.43.26.59c.17.18.38.27.62.27h2.02c.23 0 .43-.08.6-.25s.25-.37.25-.61s-.08-.44-.25-.6s-.37-.25-.6-.25h-2.02c-.24 0-.44.08-.62.25s-.26.37-.26.6"/></svg></span>
<span class="wx wx-thunder"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.63 16.91q0 1.665.99 2.97c.99 1.305 1.52 1.47 2.58 1.79l-.66 1.68c-.03.14.02.22.14.22h2.13l-.98 4.3h.28l3.92-5.75c.04-.04.04-.09.01-.14s-.08-.07-.15-.07h-2.18l2.48-4.64c.07-.14.02-.22-.14-.22h-2.94c-.09 0-.17.05-.23.15l-1.07 2.87c-.71-.18-1.3-.57-1.77-1.16s-.7-1.26-.7-2.01c0-.83.28-1.55.85-2.17c.57-.61 1.27-.97 2.1-1.07l.53-.07c.13 0 .2-.06.2-.18l.07-.51c.11-1.08.56-1.99 1.37-2.72s1.76-1.1 2.85-1.1s2.04.37 2.85 1.1c.82.73 1.28 1.64 1.4 2.72l.07.58c0 .11.06.17.18.17h1.6c.91 0 1.68.32 2.32.95s.97 1.4.97 2.28c0 .85-.3 1.59-.89 2.21s-1.33.97-2.2 1.04c-.13 0-.2.06-.2.18v1.37c0 .11.07.17.2.17c1.33-.04 2.46-.55 3.39-1.51s1.39-2.11 1.39-3.45c0-.9-.22-1.73-.67-2.49a4.9 4.9 0 0 0-1.81-1.8c-.77-.44-1.6-.66-2.5-.66h-.31c-.33-1.33-1.04-2.42-2.11-3.26s-2.3-1.27-3.68-1.27c-1.41 0-2.67.44-3.76 1.31s-1.79 1.99-2.1 3.36c-1.11.26-2.02.83-2.74 1.73s-1.08 1.95-1.08 3.1m8.14 9.71c0 .39.19.65.58.77c.01 0 .05 0 .11.01s.11.01.14.01c.17 0 .33-.05.49-.15s.27-.26.32-.48l2.25-8.69c.06-.24.04-.45-.07-.65a.83.83 0 0 0-.5-.39l-.26-.03c-.16 0-.32.05-.47.15a.74.74 0 0 0-.31.45l-2.26 8.72c-.01.1-.02.19-.02.28m4.16-3.06c0 .13.03.26.1.38c.14.22.31.37.51.44c.11.03.21.05.3.05s.2-.02.32-.08q.315-.135.42-.57l1.44-5.67c.03-.14.05-.23.05-.27c0-.15-.05-.3-.16-.45s-.26-.26-.46-.32l-.26-.03c-.17 0-.33.05-.47.15a.82.82 0 0 0-.3.45l-1.46 5.7c0 .02 0 .05-.01.11c-.02.05-.02.08-.02.11"/></svg></span>
        </span>
        <p class="t roman">{{forecast.1.temp}}</p>
      </div>
      <p class="r sans">{{forecast.1.rain}}</p>
    </div>
<div class="cast-col">
      <p class="k sans">{{forecast.2.weekday}}</p>
      <div class="cast-now">
        <span class="comp-cloud" data-condition="{{forecast.2.condition}}">
          <span class="wx wx-clear"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.37 14.62c0-.24.08-.45.25-.62c.17-.16.38-.24.6-.24h2.04c.23 0 .42.08.58.25c.15.17.23.37.23.61s-.07.44-.22.61s-.35.25-.58.25H5.23c-.23 0-.43-.08-.6-.25a.83.83 0 0 1-.26-.61m2.86 6.93c0-.23.08-.43.23-.61l1.47-1.43c.15-.16.35-.23.59-.23s.44.08.6.23s.24.34.24.57c0 .24-.08.46-.24.64L8.7 22.14q-.615.48-1.23 0a.8.8 0 0 1-.24-.59m0-13.84c0-.23.08-.43.23-.61c.2-.17.41-.25.64-.25c.22 0 .42.08.59.24l1.43 1.47c.16.15.24.35.24.59q0 .36-.24.6c-.24.24-.36.24-.6.24s-.44-.08-.59-.24L7.47 8.32a.84.84 0 0 1-.24-.61m2.55 6.91c0-.93.23-1.8.7-2.6s1.1-1.44 1.91-1.91s1.67-.7 2.6-.7c.7 0 1.37.14 2.02.42c.64.28 1.2.65 1.66 1.12c.47.47.84 1.02 1.11 1.66s.41 1.32.41 2.02c0 .94-.23 1.81-.7 2.61s-1.1 1.43-1.9 1.9s-1.67.7-2.61.7s-1.81-.23-2.61-.7s-1.43-1.1-1.9-1.9c-.45-.81-.69-1.68-.69-2.62m1.7 0c0 .98.34 1.81 1.03 2.5c.68.69 1.51 1.04 2.49 1.04s1.81-.35 2.5-1.04s1.04-1.52 1.04-2.5c0-.96-.35-1.78-1.04-2.47c-.69-.68-1.52-1.02-2.5-1.02c-.97 0-1.8.34-2.48 1.02c-.7.69-1.04 1.51-1.04 2.47m2.66 7.78c0-.24.08-.44.25-.6s.37-.24.6-.24c.24 0 .45.08.61.24s.24.36.24.6v1.99c0 .24-.08.45-.25.62s-.37.25-.6.25s-.44-.08-.6-.25a.85.85 0 0 1-.25-.62zm0-15.5V4.86c0-.23.08-.43.25-.6S14.76 4 15 4s.43.08.6.25s.25.37.25.6V6.9c0 .23-.08.42-.25.58s-.37.23-.6.23s-.44-.08-.6-.23s-.26-.35-.26-.58m5.52 13.18c0-.23.08-.42.23-.56c.15-.16.34-.23.56-.23c.24 0 .44.08.6.23l1.46 1.43c.16.17.24.38.24.61s-.08.43-.24.59q-.6.465-1.2 0l-1.42-1.42a.97.97 0 0 1-.23-.65m0-10.92c0-.25.08-.45.23-.59l1.42-1.47a.84.84 0 0 1 .59-.24c.24 0 .44.08.6.25c.17.17.25.37.25.6c0 .25-.08.46-.24.62l-1.46 1.43q-.27.24-.6.24c-.23 0-.41-.08-.56-.24s-.23-.36-.23-.6m2.26 5.46c0-.24.08-.44.24-.62q.24-.24.57-.24h2.02c.23 0 .43.09.6.26s.26.37.26.6s-.09.43-.26.6s-.37.25-.6.25h-2.02c-.23 0-.43-.08-.58-.25s-.23-.36-.23-.6"/></svg></span>
<span class="wx wx-mainly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.09 13.43c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.7c-.29 0-.53.09-.72.28c-.19.17-.28.41-.28.71m1.77 6.18c0 .97.35 1.81 1.06 2.52s1.54 1.06 2.51 1.06h6.86q1.455 0 2.49-1.05c.69-.7 1.04-1.54 1.04-2.53q0-.72-.21-1.23c.83-.53 1.49-1.24 1.97-2.12s.73-1.83.73-2.84c0-.81-.16-1.59-.48-2.33a6.1 6.1 0 0 0-1.28-1.91a6.1 6.1 0 0 0-1.91-1.28c-.74-.32-1.51-.48-2.32-.48c-1.09 0-2.1.27-3.02.81s-1.65 1.27-2.18 2.18c-.53.92-.79 1.92-.79 3.01v.34q-1.5.855-1.98 2.49c-.76.24-1.36.66-1.81 1.27a3.44 3.44 0 0 0-.68 2.09M6.42 5.45c0 .28.09.51.26.67l1.61 1.69q.705.54 1.41 0c.19-.19.28-.42.28-.7c0-.27-.09-.5-.28-.7L8.05 4.76c-.21-.19-.45-.29-.7-.29c-.28 0-.51.09-.68.28s-.25.42-.25.7m.42 14.16c0-.42.13-.78.4-1.08q.405-.45 1.02-.51l.62-.08c.13 0 .2-.08.2-.23l.09-.56c.07-.58.31-1.06.73-1.44c.42-.39.91-.58 1.48-.58c.58 0 1.09.19 1.51.58q.645.585.75 1.44l.08.65c.06.15.14.23.24.23h1.32c.43 0 .8.16 1.12.47s.47.68.47 1.12c0 .45-.16.83-.47 1.15s-.69.48-1.12.48H8.43c-.45 0-.83-.16-1.13-.48c-.31-.32-.46-.71-.46-1.16m4.42-6.39c.07-1.09.49-2.01 1.27-2.76c.77-.74 1.71-1.12 2.79-1.12c1.11 0 2.06.4 2.84 1.19s1.17 1.76 1.17 2.89q0 1.05-.51 1.95c-.34.6-.8 1.08-1.38 1.45c-.59-.49-1.27-.73-2.03-.73c-.29-.88-.81-1.57-1.54-2.09s-1.56-.78-2.48-.78zm3.09-8.75c0 .27.1.51.29.7s.42.29.69.29c.28 0 .51-.1.7-.29a.95.95 0 0 0 .29-.7V2.13c0-.26-.1-.48-.29-.66a.97.97 0 0 0-.7-.27q-.405 0-.69.27c-.19.18-.29.4-.29.66zm6.32 15.23c0 .27.09.5.27.7l1.64 1.62q.63.63 1.41 0c.18-.17.26-.39.26-.68c0-.27-.09-.49-.26-.67L22.3 19a.95.95 0 0 0-.68-.25c-.28 0-.5.09-.68.27s-.27.41-.27.68m0-12.61q0 .42.27.72c.18.18.41.27.68.27s.5-.09.68-.27l1.69-1.69c.18-.17.26-.39.26-.67s-.1-.51-.29-.69s-.42-.28-.7-.28c-.26 0-.49.1-.68.29L20.94 6.4q-.27.27-.27.69m2.58 6.34c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.69c-.29 0-.53.09-.72.28c-.19.17-.29.41-.29.71"/></svg></span>
<span class="wx wx-partly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.9q0 1.35.66 2.49c.66 1.14 1.04 1.36 1.8 1.8s1.58.66 2.47.66h10.83c.89 0 1.72-.22 2.48-.66s1.37-1.04 1.81-1.8s.67-1.59.67-2.49c0-.66-.14-1.33-.42-2c.76-.92 1.14-2.03 1.14-3.3c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67s-1.02-.85-1.67-1.12c-.65-.28-1.33-.41-2.04-.41c-1.48 0-2.77.58-3.88 1.74q-1.155-.66-2.7-.66c-1.41 0-2.65.44-3.73 1.31a5.8 5.8 0 0 0-2.08 3.35c-1.12.26-2.03.83-2.74 1.73s-1.07 1.92-1.07 3.07m1.71 0c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.03c.12 0 .19-.06.19-.18l.07-.54c.14-1.08.61-1.99 1.41-2.71c.8-.73 1.74-1.09 2.81-1.09c1.1 0 2.06.37 2.87 1.1a4 4 0 0 1 1.37 2.71l.07.58c.02.11.09.17.21.17h1.61q1.32 0 2.28.96c.64.64.96 1.39.96 2.27c0 .91-.32 1.68-.95 2.32s-1.4.96-2.28.96H6.49c-.88 0-1.63-.32-2.27-.97c-.63-.65-.95-1.42-.95-2.32m6.7-12.27q0 .36.24.63l.66.64c.25.19.46.27.64.25c.21 0 .39-.09.55-.26s.24-.38.24-.62s-.09-.44-.26-.59l-.59-.66a.9.9 0 0 0-.61-.24c-.24 0-.45.08-.62.25c-.17.16-.25.36-.25.6m5.34 4.43c.69-.67 1.51-1 2.45-1c.99 0 1.83.34 2.52 1.03s1.04 1.52 1.04 2.51c0 .62-.17 1.24-.51 1.84c-.97-.96-2.13-1.44-3.49-1.44H17c-.25-1.09-.81-2.07-1.69-2.94m1.63-5.28c0 .26.08.46.23.62s.35.23.59.23c.26 0 .46-.08.62-.23c.16-.16.23-.36.23-.62V1.73c0-.24-.08-.43-.24-.59s-.36-.23-.61-.23c-.24 0-.43.08-.59.23s-.23.35-.23.59zm5.52 2.29c0 .26.07.46.22.62c.21.16.42.24.62.24c.18 0 .38-.08.59-.24l1.43-1.43c.16-.18.24-.39.24-.64q0-.36-.24-.6a.8.8 0 0 0-.59-.24c-.24 0-.43.08-.58.24l-1.47 1.43c-.15.19-.22.39-.22.62m.79 11.84c0 .24.08.45.25.63l.65.63c.15.16.34.24.58.24s.44-.08.6-.25a.86.86 0 0 0 .24-.62c0-.22-.08-.42-.24-.58l-.65-.65a.78.78 0 0 0-.57-.24q-.36 0-.6.24c-.17.16-.26.36-.26.6m1.47-6.31c0 .23.09.42.26.58c.16.16.37.24.61.24h2.04c.23 0 .42-.08.58-.23s.23-.35.23-.59s-.08-.44-.23-.6s-.35-.25-.58-.25h-2.04c-.24 0-.44.08-.61.25a.8.8 0 0 0-.26.6"/></svg></span>
<span class="wx wx-overcast"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.89 17.6c0-.99.31-1.88.93-2.65s1.41-1.27 2.38-1.49c.26-1.17.85-2.14 1.78-2.88c.93-.75 2-1.12 3.22-1.12c1.18 0 2.24.36 3.16 1.09c.93.73 1.53 1.66 1.8 2.8h.27c1.18 0 2.18.41 3.01 1.24s1.25 1.83 1.25 3c0 1.18-.42 2.18-1.25 3.01s-1.83 1.25-3.01 1.25H8.16c-.58 0-1.13-.11-1.65-.34s-.99-.51-1.37-.89s-.68-.84-.91-1.36s-.34-1.09-.34-1.66m1.45 0c0 .76.28 1.42.82 1.96s1.21.82 1.99.82h9.28c.77 0 1.44-.27 1.99-.82s.83-1.2.83-1.96s-.27-1.42-.83-1.96c-.55-.54-1.21-.82-1.99-.82h-1.39q-.15 0-.15-.15l-.07-.49c-.1-.94-.5-1.73-1.19-2.35s-1.51-.93-2.45-.93s-1.76.31-2.46.94c-.7.62-1.09 1.41-1.18 2.34l-.07.42c0 .1-.05.15-.16.15l-.45.07c-.72.06-1.32.36-1.81.89c-.46.53-.71 1.16-.71 1.89m8.85-8.72c-.1.09-.08.16.07.21c.43.19.79.37 1.08.55c.11.03.19.02.22-.03c.61-.57 1.31-.86 2.12-.86s1.5.27 2.1.81c.59.54.92 1.21.99 2l.09.64h1.42c.65 0 1.21.23 1.68.7s.7 1.02.7 1.66c0 .6-.21 1.12-.62 1.57s-.92.7-1.53.77c-.1 0-.15.05-.15.16v1.13c0 .11.05.16.15.16c1.01-.06 1.86-.46 2.55-1.19s1.04-1.6 1.04-2.6c0-1.06-.37-1.96-1.12-2.7c-.75-.75-1.65-1.12-2.7-1.12h-.15c-.26-1-.81-1.82-1.65-2.47c-.83-.65-1.77-.97-2.8-.97c-1.4-.01-2.57.52-3.49 1.58"/></svg></span>
<span class="wx wx-fog"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M2.62 21.05c0-.24.08-.45.25-.61q.255-.24.63-.24h18.67a.82.82 0 0 1 .85.85c0 .23-.08.43-.25.58c-.17.16-.37.23-.6.23H3.5c-.25 0-.46-.08-.63-.23a.76.76 0 0 1-.25-.58m2.62-3.14c0-.24.09-.44.26-.6c.15-.15.35-.23.59-.23h18.67c.23 0 .42.08.58.24s.23.35.23.59s-.08.44-.23.6c-.16.17-.35.25-.58.25H6.09c-.24 0-.44-.08-.6-.25a.82.82 0 0 1-.25-.6m.13-2.39c0 .09.05.13.15.13h1.43c.06 0 .13-.05.2-.16c.24-.52.59-.94 1.06-1.27s.99-.52 1.55-.56l.55-.07c.11 0 .17-.06.17-.18l.07-.5c.11-1.08.56-1.98 1.37-2.7q1.215-1.08 2.85-1.08c1.08 0 2.02.36 2.83 1.07c.8.71 1.26 1.61 1.37 2.68l.08.57c0 .11.07.17.2.17h1.59c.64 0 1.23.17 1.76.52s.92.8 1.18 1.37c.07.11.14.16.21.16h1.43c.12 0 .17-.07.14-.23c-.29-1.02-.88-1.86-1.74-2.51c-.87-.65-1.86-.97-2.97-.97h-.32q-.495-1.995-2.1-3.27c-1.605-1.275-2.28-1.27-3.65-1.27c-1.4 0-2.64.44-3.73 1.32s-1.78 2-2.09 3.36c-.85.2-1.6.6-2.24 1.21s-1.09 1.33-1.34 2.18v-.04c-.01 0-.01.03-.01.07m1.61 8.59c0-.24.09-.43.26-.59c.15-.15.35-.23.6-.23h18.68c.24 0 .44.08.6.23c.17.16.25.35.25.58c0 .24-.08.44-.25.61s-.37.25-.6.25H7.84c-.23 0-.43-.09-.6-.26a.77.77 0 0 1-.26-.59"/></svg></span>
<span class="wx wx-drizzle"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.01-2.48 2.1-3.35s2.35-1.31 3.76-1.31c1.38 0 2.6.43 3.68 1.27A5.88 5.88 0 0 1 20.1 12h.31c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47q0 2.01-1.38 3.45c-1.38 1.44-2.05 1.47-3.38 1.51c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.86-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.32-1.62-.98-2.26q-.975-.96-2.31-.96h-1.6c-.12 0-.19-.06-.19-.17l-.07-.58a4.1 4.1 0 0 0-1.38-2.71c-.82-.73-1.77-1.1-2.85-1.1c-1.09 0-2.05.36-2.86 1.09s-1.27 1.63-1.38 2.71l-.06.54c0 .12-.07.18-.2.18l-.53.03c-.82.04-1.51.37-2.09 1s-.86 1.37-.86 2.22c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.08-1.37-3.41m5.93.88c0-.24.12-.57.37-.99c.24-.42.47-.75.68-1.01c.21-.24.34-.38.38-.42l.36.4c.26.28.5.61.72 1.02c.22.4.33.74.33 1c0 .39-.13.72-.4.98s-.6.39-1 .39c-.39 0-.73-.13-1.01-.4c-.29-.26-.43-.59-.43-.97m2.98 3.99c0-.28.08-.59.24-.96s.35-.7.59-1.02c.18-.26.4-.54.67-.84c.26-.3.46-.52.6-.65c.07-.06.15-.14.24-.23l.24.23c.38.33.8.82 1.27 1.46c.24.33.43.68.59 1.04s.23.68.23.97c0 .64-.23 1.19-.68 1.65s-1.01.68-1.66.68c-.64 0-1.19-.23-1.65-.67c-.46-.46-.68-1.01-.68-1.66m1.47-6.66c0-.42.32-.95.97-1.6l.24.25c.18.21.33.45.48.71c.14.26.22.47.22.64c0 .26-.09.48-.28.66c-.18.18-.4.28-.66.28c-.27 0-.5-.09-.69-.28a.87.87 0 0 1-.28-.66"/></svg></span>
<span class="wx wx-rain"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.02-2.48 2.11-3.36s2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47c0 .88-.21 1.69-.63 2.44s-1 1.35-1.73 1.8s-1.53.69-2.4.71c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.33-1.62-.98-2.26s-1.42-.96-2.31-.96h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58a4.08 4.08 0 0 0-1.39-2.71c-.82-.73-1.76-1.09-2.85-1.09s-2.05.36-2.85 1.09a4.02 4.02 0 0 0-1.36 2.71l-.07.53c0 .12-.07.19-.2.19l-.53.03c-.83.1-1.53.46-2.1 1.07s-.85 1.33-.85 2.16c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.1-1.37-3.43m5.35 6.69c0-.04.01-.11.04-.2l1.63-5.77a.837.837 0 0 1 1.02-.56c.24.04.42.17.54.37s.15.42.08.67l-1.63 5.73c-.12.43-.4.64-.82.64c-.04 0-.07-.01-.11-.02c-.06-.02-.09-.03-.1-.03a.83.83 0 0 1-.49-.33a.9.9 0 0 1-.16-.5m2.62 2.81l2.44-8.77c.04-.19.14-.34.3-.44s.32-.15.49-.15q.135 0 .27.03c.22.06.38.19.49.39s.13.41.07.64l-2.43 8.78c-.04.17-.13.31-.29.43s-.32.18-.51.18c-.09 0-.18-.02-.25-.05c-.2-.05-.37-.18-.52-.39c-.11-.18-.13-.39-.06-.65m4.13-2.79c0-.04.01-.11.04-.23l1.63-5.77a.83.83 0 0 1 .3-.44c.15-.1.3-.15.46-.15c.08 0 .17.01.26.03c.21.06.36.16.46.31s.15.31.15.47c0 .03-.01.08-.02.14s-.02.1-.02.12l-1.63 5.73c-.04.19-.13.35-.28.46s-.32.17-.51.17l-.24-.05a.8.8 0 0 1-.46-.32a.9.9 0 0 1-.14-.47"/></svg></span>
<span class="wx wx-snow"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.95c0-1.16.35-2.18 1.06-3.08s1.62-1.48 2.74-1.76q.465-2.04 2.1-3.36c1.635-1.32 2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.66s1.37 1.04 1.81 1.8s.67 1.59.67 2.48c0 1.32-.46 2.47-1.39 3.42c-.92.96-2.05 1.46-3.38 1.5c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.38.9-2.23c0-.89-.32-1.65-.97-2.3s-1.42-.97-2.32-.97h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58c-.11-1.08-.58-1.99-1.39-2.72c-.82-.73-1.76-1.1-2.85-1.1c-1.1 0-2.05.37-2.86 1.11s-1.27 1.65-1.37 2.75l-.06.5c0 .12-.07.19-.2.19l-.53.07c-.83.07-1.53.41-2.1 1.04s-.85 1.35-.85 2.19c0 .85.3 1.59.9 2.23s1.33.97 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.04-2.47-.54-3.4-1.5c-.87-.96-1.33-2.11-1.33-3.43M11 21.02c0-.22.08-.42.24-.58s.35-.24.59-.24c.23 0 .43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25c-.23 0-.43-.08-.59-.25a.8.8 0 0 1-.24-.6m0 3.63q0-.36.24-.6c.16-.15.35-.23.58-.23s.43.08.59.23c.16.16.24.35.24.59s-.08.43-.24.59s-.35.23-.59.23a.84.84 0 0 1-.59-.23a.8.8 0 0 1-.23-.58m3.19-1.7c0-.23.08-.44.25-.62q.24-.24.57-.24c.23 0 .43.09.6.26s.26.37.26.6s-.08.43-.25.6s-.37.25-.61.25c-.23 0-.42-.08-.58-.25s-.24-.37-.24-.6m0-3.62c0-.23.08-.43.25-.6q.27-.24.57-.24c.24 0 .44.08.61.25a.8.8 0 0 1 .25.6c0 .23-.08.43-.25.59s-.37.24-.61.24c-.23 0-.42-.08-.58-.24a.85.85 0 0 1-.24-.6m0 7.28c0-.23.08-.43.25-.61q.24-.24.57-.24c.24 0 .44.08.61.25s.25.37.25.6s-.08.43-.25.59s-.37.24-.61.24a.824.824 0 0 1-.82-.83m3.22-5.59c0-.22.08-.41.25-.58s.37-.25.6-.25s.43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25s-.44-.08-.6-.25a.82.82 0 0 1-.25-.59m0 3.63c0-.22.08-.42.25-.6c.16-.15.36-.23.6-.23s.43.08.59.23s.23.35.23.59s-.08.43-.23.59c-.16.16-.35.23-.59.23q-.36 0-.6-.24a.76.76 0 0 1-.25-.57"/></svg></span>
<span class="wx wx-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.88c0 1.33.46 2.47 1.39 3.43s2.06 1.46 3.4 1.53c.11 0 .17-.06.17-.17v-1.34c0-.12-.06-.18-.17-.18c-.85-.04-1.57-.38-2.17-1.02s-.89-1.39-.89-2.25c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.04c.13 0 .2-.06.2-.18l.06-.53c.11-1.08.56-1.99 1.37-2.71c.81-.73 1.76-1.09 2.86-1.09c1.09 0 2.05.36 2.86 1.09s1.27 1.63 1.37 2.71l.07.57q0 .18.18.18h1.67c.88 0 1.63.32 2.27.96s.96 1.39.96 2.27q0 1.275-.9 2.22c-.9.945-1.32.98-2.16 1.05c-.11 0-.17.06-.17.18v1.34c0 .11.06.17.17.17c.88-.02 1.67-.26 2.4-.72s1.3-1.05 1.71-1.8c.42-.75.62-1.56.62-2.44c0-.71-.14-1.37-.41-1.96c.76-.94 1.13-2.03 1.13-3.28c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67a5 5 0 0 0-1.66-1.11c-.65-.28-1.33-.41-2.04-.41c-1.51 0-2.78.55-3.81 1.66c-.79-.43-1.7-.64-2.73-.64c-1.41 0-2.66.44-3.75 1.31S5.7 10.73 5.4 12.09c-1.12.26-2.05.83-2.77 1.72c-.71.89-1.07 1.92-1.07 3.07m5.41 6.7c0 .18.05.36.16.53c.11.18.26.29.45.36s.4.05.61-.06c.22-.11.36-.29.44-.55l.25-1.05c.07-.21.05-.41-.07-.62a.88.88 0 0 0-.51-.42c-.25-.06-.47-.03-.67.08s-.32.3-.37.53l-.28.99c0 .05-.01.12-.01.21m1.31-4.72c0 .38.21.64.64.79c.22.08.43.06.64-.05s.34-.29.41-.53l.24-1.03c.07-.21.05-.41-.07-.62a.82.82 0 0 0-.51-.42c-.24-.06-.47-.04-.67.08s-.32.29-.37.52l-.3 1.02c0 .08-.01.16-.01.24m1.22 7.89c0 .16.06.33.17.5s.28.29.49.36c.01 0 .04 0 .1.01s.11.01.15.01c.14 0 .26-.02.37-.07c.19-.08.33-.27.41-.58l.27-.99c.07-.23.05-.45-.07-.65a.85.85 0 0 0-.51-.4a.78.78 0 0 0-.65.07c-.2.12-.34.29-.4.51l-.28 1.02c-.04.09-.05.16-.05.21m.46-22.07c0 .25.08.46.25.62l.66.65q.51.51 1.17 0a.87.87 0 0 0 .24-.61c0-.23-.08-.43-.24-.61l-.63-.66a.8.8 0 0 0-.6-.24c-.23 0-.43.08-.6.25c-.17.16-.25.36-.25.6m.89 17.28c0 .17.05.34.16.51s.26.28.47.35c.23.07.44.05.64-.05c.19-.1.33-.29.4-.56l.24-1.01c.07-.23.05-.45-.06-.65a.85.85 0 0 0-1.18-.33c-.2.12-.33.3-.37.53l-.28 1.03c-.02.03-.02.09-.02.18m2.78 1.72c.02.38.23.65.63.83l.25.04c.16 0 .32-.05.47-.16s.26-.27.32-.5l.29-1.01a.84.84 0 0 0-.09-.66c-.12-.2-.3-.33-.53-.37c-.21-.07-.41-.05-.62.07s-.34.29-.41.51l-.27 1.02c-.01.02-.01.05-.02.08s-.01.06-.02.08s0 .05 0 .07m1.4-4.76q0 .24.15.48c.1.16.25.27.45.32l.25.03c.19 0 .37-.06.52-.18s.24-.28.28-.47l.27-.99c.07-.24.05-.45-.07-.65a.78.78 0 0 0-.51-.39a.8.8 0 0 0-.64.06c-.2.11-.33.28-.39.5l-.3 1.06c0 .08-.01.16-.01.23m.33-9.86q.99-.96 2.4-.96c.98 0 1.82.35 2.51 1.04s1.04 1.53 1.04 2.51c0 .56-.16 1.15-.47 1.76c-.96-.96-2.11-1.43-3.47-1.43h-.34a5.7 5.7 0 0 0-1.67-2.92m1.54-5.23a.82.82 0 0 0 .85.85a.82.82 0 0 0 .85-.85V1.81c0-.25-.08-.46-.24-.62S18 .95 17.75.95s-.45.08-.61.24s-.24.37-.24.62zm5.55 2.29c0 .25.08.45.23.61c.21.17.41.25.62.25c.19 0 .38-.08.59-.25l1.43-1.43q.24-.27.24-.63t-.24-.6c-.16-.16-.36-.24-.59-.24s-.43.08-.61.24L22.68 5.5c-.15.18-.23.38-.23.62m.79 11.83c0 .23.09.44.26.63l.62.64c.21.21.41.31.62.31c.19 0 .39-.1.58-.31c.18-.18.27-.39.26-.61a.87.87 0 0 0-.26-.6l-.65-.66a.78.78 0 0 0-.57-.24c-.24 0-.44.08-.61.25c-.16.16-.25.36-.25.59m1.47-6.31c0 .22.08.42.24.58s.36.24.58.24h2.04c.26 0 .47-.08.63-.23c.16-.16.24-.35.24-.59c0-.25-.08-.46-.25-.62a.86.86 0 0 0-.62-.24h-2.04c-.23 0-.43.08-.59.25c-.15.17-.23.38-.23.61"/></svg></span>
<span class="wx wx-snow-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.58 16.93c0 .86.21 1.67.64 2.41c.42.74 1 1.34 1.74 1.79c.73.45 1.54.69 2.4.71c.11 0 .17-.06.17-.17v-1.33c0-.12-.06-.19-.17-.19c-.85-.04-1.58-.38-2.18-1.02s-.9-1.37-.9-2.21c0-.82.28-1.54.85-2.16c.57-.61 1.26-.97 2.1-1.07l.53-.06c.12 0 .18-.06.18-.19l.08-.51c.11-1.09.56-2 1.36-2.73s1.75-1.09 2.85-1.09c1.09 0 2.04.36 2.85 1.09q1.23 1.095 1.38 2.7l.07.58c0 .11.06.17.17.17h1.61q1.35 0 2.31.96c.64.64.96 1.4.96 2.29c0 .84-.3 1.57-.9 2.21c-.6.63-1.33.97-2.17 1.02c-.12 0-.19.06-.19.19v1.33c0 .11.06.17.19.17c1.33-.04 2.45-.54 3.38-1.5s1.39-2.09 1.39-3.41c0-.76-.14-1.43-.43-2.03c.75-.93 1.15-2.03 1.15-3.28c0-.94-.23-1.81-.7-2.61s-1.11-1.44-1.91-1.91s-1.68-.7-2.62-.7c-1.54 0-2.83.58-3.87 1.73c-.81-.44-1.71-.66-2.69-.66c-1.41 0-2.65.44-3.74 1.31s-1.78 1.99-2.09 3.34c-1.12.28-2.03.86-2.74 1.75c-.71.9-1.06 1.92-1.06 3.08m6.34 4.05c0 .24.08.44.24.61s.35.25.59.25c.23 0 .43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24c-.23 0-.43.08-.59.24s-.24.36-.24.58m0 3.63q0 .315.24.57c.18.16.37.24.58.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23a.84.84 0 0 0-.59.23c-.14.15-.22.35-.22.59M9.97 4.68c0 .24.08.44.24.59l.66.66c.16.16.34.25.53.25c.21.03.41-.04.61-.22q.3-.27.3-.63c0-.24-.08-.46-.24-.64l-.64-.61a.73.73 0 0 0-.58-.25c-.25 0-.46.08-.63.25c-.17.16-.25.36-.25.6M11.1 22.9q0 .33.24.6c.16.16.36.24.58.24q.36 0 .6-.24c.24-.24.25-.36.25-.6c0-.23-.08-.43-.25-.6s-.37-.25-.6-.25s-.42.08-.58.25s-.24.37-.24.6m0-3.6c0 .23.08.42.24.58s.36.24.58.24q.36 0 .6-.24c.17-.16.25-.35.25-.59c0-.23-.08-.43-.25-.59s-.37-.24-.6-.24s-.42.08-.58.24s-.24.37-.24.6m0 7.26q0 .33.24.57c.17.17.36.25.58.25c.24 0 .44-.08.6-.23c.17-.16.25-.35.25-.59s-.08-.44-.25-.6a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25q-.24.255-.24.6m3.22-5.58c0 .24.08.44.24.61s.36.25.59.25s.43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24s-.43.08-.59.24s-.24.36-.24.58m0 3.63c0 .21.08.4.23.57q.27.24.6.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23q-.36 0-.6.24c-.14.15-.22.35-.22.58m.98-15.55c.69-.66 1.51-.99 2.47-.99c.97 0 1.8.35 2.48 1.04c.69.69 1.03 1.53 1.03 2.49c0 .62-.17 1.24-.51 1.84c-.95-.96-2.11-1.44-3.47-1.44h-.32q-.45-1.755-1.68-2.94m1.6-5.22c0 .23.08.43.25.58s.37.23.61.23s.43-.08.59-.23c.16-.16.23-.35.23-.58V1.8c0-.24-.08-.44-.24-.61S18 .94 17.77.94s-.43.09-.6.26s-.26.37-.26.6v2.04zm5.52 2.27c0 .23.08.43.25.59c.15.16.34.24.56.26s.43-.07.62-.26l1.43-1.43c.18-.18.26-.38.26-.61c0-.24-.09-.44-.26-.61a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25l-1.43 1.46c-.17.16-.25.36-.25.6m.8 11.8c0 .25.08.46.24.62l.64.63c.24.16.46.24.64.24c.21 0 .39-.09.56-.26s.25-.38.25-.61s-.09-.42-.26-.58l-.62-.65c-.18-.16-.38-.24-.61-.24s-.43.08-.59.25c-.17.16-.25.36-.25.6m1.45-6.31c0 .24.09.43.26.59c.17.18.38.27.62.27h2.02c.23 0 .43-.08.6-.25s.25-.37.25-.61s-.08-.44-.25-.6s-.37-.25-.6-.25h-2.02c-.24 0-.44.08-.62.25s-.26.37-.26.6"/></svg></span>
<span class="wx wx-thunder"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.63 16.91q0 1.665.99 2.97c.99 1.305 1.52 1.47 2.58 1.79l-.66 1.68c-.03.14.02.22.14.22h2.13l-.98 4.3h.28l3.92-5.75c.04-.04.04-.09.01-.14s-.08-.07-.15-.07h-2.18l2.48-4.64c.07-.14.02-.22-.14-.22h-2.94c-.09 0-.17.05-.23.15l-1.07 2.87c-.71-.18-1.3-.57-1.77-1.16s-.7-1.26-.7-2.01c0-.83.28-1.55.85-2.17c.57-.61 1.27-.97 2.1-1.07l.53-.07c.13 0 .2-.06.2-.18l.07-.51c.11-1.08.56-1.99 1.37-2.72s1.76-1.1 2.85-1.1s2.04.37 2.85 1.1c.82.73 1.28 1.64 1.4 2.72l.07.58c0 .11.06.17.18.17h1.6c.91 0 1.68.32 2.32.95s.97 1.4.97 2.28c0 .85-.3 1.59-.89 2.21s-1.33.97-2.2 1.04c-.13 0-.2.06-.2.18v1.37c0 .11.07.17.2.17c1.33-.04 2.46-.55 3.39-1.51s1.39-2.11 1.39-3.45c0-.9-.22-1.73-.67-2.49a4.9 4.9 0 0 0-1.81-1.8c-.77-.44-1.6-.66-2.5-.66h-.31c-.33-1.33-1.04-2.42-2.11-3.26s-2.3-1.27-3.68-1.27c-1.41 0-2.67.44-3.76 1.31s-1.79 1.99-2.1 3.36c-1.11.26-2.02.83-2.74 1.73s-1.08 1.95-1.08 3.1m8.14 9.71c0 .39.19.65.58.77c.01 0 .05 0 .11.01s.11.01.14.01c.17 0 .33-.05.49-.15s.27-.26.32-.48l2.25-8.69c.06-.24.04-.45-.07-.65a.83.83 0 0 0-.5-.39l-.26-.03c-.16 0-.32.05-.47.15a.74.74 0 0 0-.31.45l-2.26 8.72c-.01.1-.02.19-.02.28m4.16-3.06c0 .13.03.26.1.38c.14.22.31.37.51.44c.11.03.21.05.3.05s.2-.02.32-.08q.315-.135.42-.57l1.44-5.67c.03-.14.05-.23.05-.27c0-.15-.05-.3-.16-.45s-.26-.26-.46-.32l-.26-.03c-.17 0-.33.05-.47.15a.82.82 0 0 0-.3.45l-1.46 5.7c0 .02 0 .05-.01.11c-.02.05-.02.08-.02.11"/></svg></span>
        </span>
        <p class="t roman">{{forecast.2.temp}}</p>
      </div>
      <p class="r sans">{{forecast.2.rain}}</p>
    </div>
<div class="cast-col">
      <p class="k sans">{{forecast.3.weekday}}</p>
      <div class="cast-now">
        <span class="comp-cloud" data-condition="{{forecast.3.condition}}">
          <span class="wx wx-clear"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.37 14.62c0-.24.08-.45.25-.62c.17-.16.38-.24.6-.24h2.04c.23 0 .42.08.58.25c.15.17.23.37.23.61s-.07.44-.22.61s-.35.25-.58.25H5.23c-.23 0-.43-.08-.6-.25a.83.83 0 0 1-.26-.61m2.86 6.93c0-.23.08-.43.23-.61l1.47-1.43c.15-.16.35-.23.59-.23s.44.08.6.23s.24.34.24.57c0 .24-.08.46-.24.64L8.7 22.14q-.615.48-1.23 0a.8.8 0 0 1-.24-.59m0-13.84c0-.23.08-.43.23-.61c.2-.17.41-.25.64-.25c.22 0 .42.08.59.24l1.43 1.47c.16.15.24.35.24.59q0 .36-.24.6c-.24.24-.36.24-.6.24s-.44-.08-.59-.24L7.47 8.32a.84.84 0 0 1-.24-.61m2.55 6.91c0-.93.23-1.8.7-2.6s1.1-1.44 1.91-1.91s1.67-.7 2.6-.7c.7 0 1.37.14 2.02.42c.64.28 1.2.65 1.66 1.12c.47.47.84 1.02 1.11 1.66s.41 1.32.41 2.02c0 .94-.23 1.81-.7 2.61s-1.1 1.43-1.9 1.9s-1.67.7-2.61.7s-1.81-.23-2.61-.7s-1.43-1.1-1.9-1.9c-.45-.81-.69-1.68-.69-2.62m1.7 0c0 .98.34 1.81 1.03 2.5c.68.69 1.51 1.04 2.49 1.04s1.81-.35 2.5-1.04s1.04-1.52 1.04-2.5c0-.96-.35-1.78-1.04-2.47c-.69-.68-1.52-1.02-2.5-1.02c-.97 0-1.8.34-2.48 1.02c-.7.69-1.04 1.51-1.04 2.47m2.66 7.78c0-.24.08-.44.25-.6s.37-.24.6-.24c.24 0 .45.08.61.24s.24.36.24.6v1.99c0 .24-.08.45-.25.62s-.37.25-.6.25s-.44-.08-.6-.25a.85.85 0 0 1-.25-.62zm0-15.5V4.86c0-.23.08-.43.25-.6S14.76 4 15 4s.43.08.6.25s.25.37.25.6V6.9c0 .23-.08.42-.25.58s-.37.23-.6.23s-.44-.08-.6-.23s-.26-.35-.26-.58m5.52 13.18c0-.23.08-.42.23-.56c.15-.16.34-.23.56-.23c.24 0 .44.08.6.23l1.46 1.43c.16.17.24.38.24.61s-.08.43-.24.59q-.6.465-1.2 0l-1.42-1.42a.97.97 0 0 1-.23-.65m0-10.92c0-.25.08-.45.23-.59l1.42-1.47a.84.84 0 0 1 .59-.24c.24 0 .44.08.6.25c.17.17.25.37.25.6c0 .25-.08.46-.24.62l-1.46 1.43q-.27.24-.6.24c-.23 0-.41-.08-.56-.24s-.23-.36-.23-.6m2.26 5.46c0-.24.08-.44.24-.62q.24-.24.57-.24h2.02c.23 0 .43.09.6.26s.26.37.26.6s-.09.43-.26.6s-.37.25-.6.25h-2.02c-.23 0-.43-.08-.58-.25s-.23-.36-.23-.6"/></svg></span>
<span class="wx wx-mainly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.09 13.43c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.7c-.29 0-.53.09-.72.28c-.19.17-.28.41-.28.71m1.77 6.18c0 .97.35 1.81 1.06 2.52s1.54 1.06 2.51 1.06h6.86q1.455 0 2.49-1.05c.69-.7 1.04-1.54 1.04-2.53q0-.72-.21-1.23c.83-.53 1.49-1.24 1.97-2.12s.73-1.83.73-2.84c0-.81-.16-1.59-.48-2.33a6.1 6.1 0 0 0-1.28-1.91a6.1 6.1 0 0 0-1.91-1.28c-.74-.32-1.51-.48-2.32-.48c-1.09 0-2.1.27-3.02.81s-1.65 1.27-2.18 2.18c-.53.92-.79 1.92-.79 3.01v.34q-1.5.855-1.98 2.49c-.76.24-1.36.66-1.81 1.27a3.44 3.44 0 0 0-.68 2.09M6.42 5.45c0 .28.09.51.26.67l1.61 1.69q.705.54 1.41 0c.19-.19.28-.42.28-.7c0-.27-.09-.5-.28-.7L8.05 4.76c-.21-.19-.45-.29-.7-.29c-.28 0-.51.09-.68.28s-.25.42-.25.7m.42 14.16c0-.42.13-.78.4-1.08q.405-.45 1.02-.51l.62-.08c.13 0 .2-.08.2-.23l.09-.56c.07-.58.31-1.06.73-1.44c.42-.39.91-.58 1.48-.58c.58 0 1.09.19 1.51.58q.645.585.75 1.44l.08.65c.06.15.14.23.24.23h1.32c.43 0 .8.16 1.12.47s.47.68.47 1.12c0 .45-.16.83-.47 1.15s-.69.48-1.12.48H8.43c-.45 0-.83-.16-1.13-.48c-.31-.32-.46-.71-.46-1.16m4.42-6.39c.07-1.09.49-2.01 1.27-2.76c.77-.74 1.71-1.12 2.79-1.12c1.11 0 2.06.4 2.84 1.19s1.17 1.76 1.17 2.89q0 1.05-.51 1.95c-.34.6-.8 1.08-1.38 1.45c-.59-.49-1.27-.73-2.03-.73c-.29-.88-.81-1.57-1.54-2.09s-1.56-.78-2.48-.78zm3.09-8.75c0 .27.1.51.29.7s.42.29.69.29c.28 0 .51-.1.7-.29a.95.95 0 0 0 .29-.7V2.13c0-.26-.1-.48-.29-.66a.97.97 0 0 0-.7-.27q-.405 0-.69.27c-.19.18-.29.4-.29.66zm6.32 15.23c0 .27.09.5.27.7l1.64 1.62q.63.63 1.41 0c.18-.17.26-.39.26-.68c0-.27-.09-.49-.26-.67L22.3 19a.95.95 0 0 0-.68-.25c-.28 0-.5.09-.68.27s-.27.41-.27.68m0-12.61q0 .42.27.72c.18.18.41.27.68.27s.5-.09.68-.27l1.69-1.69c.18-.17.26-.39.26-.67s-.1-.51-.29-.69s-.42-.28-.7-.28c-.26 0-.49.1-.68.29L20.94 6.4q-.27.27-.27.69m2.58 6.34c0 .27.09.49.28.67s.43.26.72.26h1.69q.405 0 .69-.27c.285-.27.29-.4.29-.66c0-.29-.09-.53-.28-.71s-.42-.28-.69-.28h-1.69c-.29 0-.53.09-.72.28c-.19.17-.29.41-.29.71"/></svg></span>
<span class="wx wx-partly"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.9q0 1.35.66 2.49c.66 1.14 1.04 1.36 1.8 1.8s1.58.66 2.47.66h10.83c.89 0 1.72-.22 2.48-.66s1.37-1.04 1.81-1.8s.67-1.59.67-2.49c0-.66-.14-1.33-.42-2c.76-.92 1.14-2.03 1.14-3.3c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67s-1.02-.85-1.67-1.12c-.65-.28-1.33-.41-2.04-.41c-1.48 0-2.77.58-3.88 1.74q-1.155-.66-2.7-.66c-1.41 0-2.65.44-3.73 1.31a5.8 5.8 0 0 0-2.08 3.35c-1.12.26-2.03.83-2.74 1.73s-1.07 1.92-1.07 3.07m1.71 0c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.03c.12 0 .19-.06.19-.18l.07-.54c.14-1.08.61-1.99 1.41-2.71c.8-.73 1.74-1.09 2.81-1.09c1.1 0 2.06.37 2.87 1.1a4 4 0 0 1 1.37 2.71l.07.58c.02.11.09.17.21.17h1.61q1.32 0 2.28.96c.64.64.96 1.39.96 2.27c0 .91-.32 1.68-.95 2.32s-1.4.96-2.28.96H6.49c-.88 0-1.63-.32-2.27-.97c-.63-.65-.95-1.42-.95-2.32m6.7-12.27q0 .36.24.63l.66.64c.25.19.46.27.64.25c.21 0 .39-.09.55-.26s.24-.38.24-.62s-.09-.44-.26-.59l-.59-.66a.9.9 0 0 0-.61-.24c-.24 0-.45.08-.62.25c-.17.16-.25.36-.25.6m5.34 4.43c.69-.67 1.51-1 2.45-1c.99 0 1.83.34 2.52 1.03s1.04 1.52 1.04 2.51c0 .62-.17 1.24-.51 1.84c-.97-.96-2.13-1.44-3.49-1.44H17c-.25-1.09-.81-2.07-1.69-2.94m1.63-5.28c0 .26.08.46.23.62s.35.23.59.23c.26 0 .46-.08.62-.23c.16-.16.23-.36.23-.62V1.73c0-.24-.08-.43-.24-.59s-.36-.23-.61-.23c-.24 0-.43.08-.59.23s-.23.35-.23.59zm5.52 2.29c0 .26.07.46.22.62c.21.16.42.24.62.24c.18 0 .38-.08.59-.24l1.43-1.43c.16-.18.24-.39.24-.64q0-.36-.24-.6a.8.8 0 0 0-.59-.24c-.24 0-.43.08-.58.24l-1.47 1.43c-.15.19-.22.39-.22.62m.79 11.84c0 .24.08.45.25.63l.65.63c.15.16.34.24.58.24s.44-.08.6-.25a.86.86 0 0 0 .24-.62c0-.22-.08-.42-.24-.58l-.65-.65a.78.78 0 0 0-.57-.24q-.36 0-.6.24c-.17.16-.26.36-.26.6m1.47-6.31c0 .23.09.42.26.58c.16.16.37.24.61.24h2.04c.23 0 .42-.08.58-.23s.23-.35.23-.59s-.08-.44-.23-.6s-.35-.25-.58-.25h-2.04c-.24 0-.44.08-.61.25a.8.8 0 0 0-.26.6"/></svg></span>
<span class="wx wx-overcast"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M3.89 17.6c0-.99.31-1.88.93-2.65s1.41-1.27 2.38-1.49c.26-1.17.85-2.14 1.78-2.88c.93-.75 2-1.12 3.22-1.12c1.18 0 2.24.36 3.16 1.09c.93.73 1.53 1.66 1.8 2.8h.27c1.18 0 2.18.41 3.01 1.24s1.25 1.83 1.25 3c0 1.18-.42 2.18-1.25 3.01s-1.83 1.25-3.01 1.25H8.16c-.58 0-1.13-.11-1.65-.34s-.99-.51-1.37-.89s-.68-.84-.91-1.36s-.34-1.09-.34-1.66m1.45 0c0 .76.28 1.42.82 1.96s1.21.82 1.99.82h9.28c.77 0 1.44-.27 1.99-.82s.83-1.2.83-1.96s-.27-1.42-.83-1.96c-.55-.54-1.21-.82-1.99-.82h-1.39q-.15 0-.15-.15l-.07-.49c-.1-.94-.5-1.73-1.19-2.35s-1.51-.93-2.45-.93s-1.76.31-2.46.94c-.7.62-1.09 1.41-1.18 2.34l-.07.42c0 .1-.05.15-.16.15l-.45.07c-.72.06-1.32.36-1.81.89c-.46.53-.71 1.16-.71 1.89m8.85-8.72c-.1.09-.08.16.07.21c.43.19.79.37 1.08.55c.11.03.19.02.22-.03c.61-.57 1.31-.86 2.12-.86s1.5.27 2.1.81c.59.54.92 1.21.99 2l.09.64h1.42c.65 0 1.21.23 1.68.7s.7 1.02.7 1.66c0 .6-.21 1.12-.62 1.57s-.92.7-1.53.77c-.1 0-.15.05-.15.16v1.13c0 .11.05.16.15.16c1.01-.06 1.86-.46 2.55-1.19s1.04-1.6 1.04-2.6c0-1.06-.37-1.96-1.12-2.7c-.75-.75-1.65-1.12-2.7-1.12h-.15c-.26-1-.81-1.82-1.65-2.47c-.83-.65-1.77-.97-2.8-.97c-1.4-.01-2.57.52-3.49 1.58"/></svg></span>
<span class="wx wx-fog"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M2.62 21.05c0-.24.08-.45.25-.61q.255-.24.63-.24h18.67a.82.82 0 0 1 .85.85c0 .23-.08.43-.25.58c-.17.16-.37.23-.6.23H3.5c-.25 0-.46-.08-.63-.23a.76.76 0 0 1-.25-.58m2.62-3.14c0-.24.09-.44.26-.6c.15-.15.35-.23.59-.23h18.67c.23 0 .42.08.58.24s.23.35.23.59s-.08.44-.23.6c-.16.17-.35.25-.58.25H6.09c-.24 0-.44-.08-.6-.25a.82.82 0 0 1-.25-.6m.13-2.39c0 .09.05.13.15.13h1.43c.06 0 .13-.05.2-.16c.24-.52.59-.94 1.06-1.27s.99-.52 1.55-.56l.55-.07c.11 0 .17-.06.17-.18l.07-.5c.11-1.08.56-1.98 1.37-2.7q1.215-1.08 2.85-1.08c1.08 0 2.02.36 2.83 1.07c.8.71 1.26 1.61 1.37 2.68l.08.57c0 .11.07.17.2.17h1.59c.64 0 1.23.17 1.76.52s.92.8 1.18 1.37c.07.11.14.16.21.16h1.43c.12 0 .17-.07.14-.23c-.29-1.02-.88-1.86-1.74-2.51c-.87-.65-1.86-.97-2.97-.97h-.32q-.495-1.995-2.1-3.27c-1.605-1.275-2.28-1.27-3.65-1.27c-1.4 0-2.64.44-3.73 1.32s-1.78 2-2.09 3.36c-.85.2-1.6.6-2.24 1.21s-1.09 1.33-1.34 2.18v-.04c-.01 0-.01.03-.01.07m1.61 8.59c0-.24.09-.43.26-.59c.15-.15.35-.23.6-.23h18.68c.24 0 .44.08.6.23c.17.16.25.35.25.58c0 .24-.08.44-.25.61s-.37.25-.6.25H7.84c-.23 0-.43-.09-.6-.26a.77.77 0 0 1-.26-.59"/></svg></span>
<span class="wx wx-drizzle"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.01-2.48 2.1-3.35s2.35-1.31 3.76-1.31c1.38 0 2.6.43 3.68 1.27A5.88 5.88 0 0 1 20.1 12h.31c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47q0 2.01-1.38 3.45c-1.38 1.44-2.05 1.47-3.38 1.51c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.86-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.32-1.62-.98-2.26q-.975-.96-2.31-.96h-1.6c-.12 0-.19-.06-.19-.17l-.07-.58a4.1 4.1 0 0 0-1.38-2.71c-.82-.73-1.77-1.1-2.85-1.1c-1.09 0-2.05.36-2.86 1.09s-1.27 1.63-1.38 2.71l-.06.54c0 .12-.07.18-.2.18l-.53.03c-.82.04-1.51.37-2.09 1s-.86 1.37-.86 2.22c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.08-1.37-3.41m5.93.88c0-.24.12-.57.37-.99c.24-.42.47-.75.68-1.01c.21-.24.34-.38.38-.42l.36.4c.26.28.5.61.72 1.02c.22.4.33.74.33 1c0 .39-.13.72-.4.98s-.6.39-1 .39c-.39 0-.73-.13-1.01-.4c-.29-.26-.43-.59-.43-.97m2.98 3.99c0-.28.08-.59.24-.96s.35-.7.59-1.02c.18-.26.4-.54.67-.84c.26-.3.46-.52.6-.65c.07-.06.15-.14.24-.23l.24.23c.38.33.8.82 1.27 1.46c.24.33.43.68.59 1.04s.23.68.23.97c0 .64-.23 1.19-.68 1.65s-1.01.68-1.66.68c-.64 0-1.19-.23-1.65-.67c-.46-.46-.68-1.01-.68-1.66m1.47-6.66c0-.42.32-.95.97-1.6l.24.25c.18.21.33.45.48.71c.14.26.22.47.22.64c0 .26-.09.48-.28.66c-.18.18-.4.28-.66.28c-.27 0-.5-.09-.69-.28a.87.87 0 0 1-.28-.66"/></svg></span>
<span class="wx wx-rain"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.91c0-1.15.36-2.17 1.08-3.07a4.82 4.82 0 0 1 2.73-1.73c.31-1.36 1.02-2.48 2.11-3.36s2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.65s1.37 1.03 1.81 1.78s.67 1.58.67 2.47c0 .88-.21 1.69-.63 2.44s-1 1.35-1.73 1.8s-1.53.69-2.4.71c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.39.9-2.26s-.33-1.62-.98-2.26s-1.42-.96-2.31-.96h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58a4.08 4.08 0 0 0-1.39-2.71c-.82-.73-1.76-1.09-2.85-1.09s-2.05.36-2.85 1.09a4.02 4.02 0 0 0-1.36 2.71l-.07.53c0 .12-.07.19-.2.19l-.53.03c-.83.1-1.53.46-2.1 1.07s-.85 1.33-.85 2.16c0 .87.3 1.62.9 2.26s1.33.98 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.06-2.47-.57-3.4-1.53s-1.37-2.1-1.37-3.43m5.35 6.69c0-.04.01-.11.04-.2l1.63-5.77a.837.837 0 0 1 1.02-.56c.24.04.42.17.54.37s.15.42.08.67l-1.63 5.73c-.12.43-.4.64-.82.64c-.04 0-.07-.01-.11-.02c-.06-.02-.09-.03-.1-.03a.83.83 0 0 1-.49-.33a.9.9 0 0 1-.16-.5m2.62 2.81l2.44-8.77c.04-.19.14-.34.3-.44s.32-.15.49-.15q.135 0 .27.03c.22.06.38.19.49.39s.13.41.07.64l-2.43 8.78c-.04.17-.13.31-.29.43s-.32.18-.51.18c-.09 0-.18-.02-.25-.05c-.2-.05-.37-.18-.52-.39c-.11-.18-.13-.39-.06-.65m4.13-2.79c0-.04.01-.11.04-.23l1.63-5.77a.83.83 0 0 1 .3-.44c.15-.1.3-.15.46-.15c.08 0 .17.01.26.03c.21.06.36.16.46.31s.15.31.15.47c0 .03-.01.08-.02.14s-.02.1-.02.12l-1.63 5.73c-.04.19-.13.35-.28.46s-.32.17-.51.17l-.24-.05a.8.8 0 0 1-.46-.32a.9.9 0 0 1-.14-.47"/></svg></span>
<span class="wx wx-snow"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.64 16.95c0-1.16.35-2.18 1.06-3.08s1.62-1.48 2.74-1.76q.465-2.04 2.1-3.36c1.635-1.32 2.34-1.31 3.75-1.31c1.38 0 2.6.43 3.68 1.28s1.78 1.95 2.1 3.29h.32c.89 0 1.72.22 2.48.66s1.37 1.04 1.81 1.8s.67 1.59.67 2.48c0 1.32-.46 2.47-1.39 3.42c-.92.96-2.05 1.46-3.38 1.5c-.13 0-.2-.06-.2-.17v-1.33c0-.12.07-.18.2-.18c.85-.04 1.58-.38 2.18-1.02s.9-1.38.9-2.23c0-.89-.32-1.65-.97-2.3s-1.42-.97-2.32-.97h-1.61c-.12 0-.18-.06-.18-.17l-.08-.58c-.11-1.08-.58-1.99-1.39-2.72c-.82-.73-1.76-1.1-2.85-1.1c-1.1 0-2.05.37-2.86 1.11s-1.27 1.65-1.37 2.75l-.06.5c0 .12-.07.19-.2.19l-.53.07c-.83.07-1.53.41-2.1 1.04s-.85 1.35-.85 2.19c0 .85.3 1.59.9 2.23s1.33.97 2.18 1.02c.11 0 .17.06.17.18v1.33c0 .11-.06.17-.17.17c-1.34-.04-2.47-.54-3.4-1.5c-.87-.96-1.33-2.11-1.33-3.43M11 21.02c0-.22.08-.42.24-.58s.35-.24.59-.24c.23 0 .43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25c-.23 0-.43-.08-.59-.25a.8.8 0 0 1-.24-.6m0 3.63q0-.36.24-.6c.16-.15.35-.23.58-.23s.43.08.59.23c.16.16.24.35.24.59s-.08.43-.24.59s-.35.23-.59.23a.84.84 0 0 1-.59-.23a.8.8 0 0 1-.23-.58m3.19-1.7c0-.23.08-.44.25-.62q.24-.24.57-.24c.23 0 .43.09.6.26s.26.37.26.6s-.08.43-.25.6s-.37.25-.61.25c-.23 0-.42-.08-.58-.25s-.24-.37-.24-.6m0-3.62c0-.23.08-.43.25-.6q.27-.24.57-.24c.24 0 .44.08.61.25a.8.8 0 0 1 .25.6c0 .23-.08.43-.25.59s-.37.24-.61.24c-.23 0-.42-.08-.58-.24a.85.85 0 0 1-.24-.6m0 7.28c0-.23.08-.43.25-.61q.24-.24.57-.24c.24 0 .44.08.61.25s.25.37.25.6s-.08.43-.25.59s-.37.24-.61.24a.824.824 0 0 1-.82-.83m3.22-5.59c0-.22.08-.41.25-.58s.37-.25.6-.25s.43.08.59.24s.24.36.24.58q0 .36-.24.6c-.16.17-.35.25-.59.25s-.44-.08-.6-.25a.82.82 0 0 1-.25-.59m0 3.63c0-.22.08-.42.25-.6c.16-.15.36-.23.6-.23s.43.08.59.23s.23.35.23.59s-.08.43-.23.59c-.16.16-.35.23-.59.23q-.36 0-.6-.24a.76.76 0 0 1-.25-.57"/></svg></span>
<span class="wx wx-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.56 16.88c0 1.33.46 2.47 1.39 3.43s2.06 1.46 3.4 1.53c.11 0 .17-.06.17-.17v-1.34c0-.12-.06-.18-.17-.18c-.85-.04-1.57-.38-2.17-1.02s-.89-1.39-.89-2.25c0-.84.28-1.56.84-2.17s1.26-.96 2.1-1.06l.5-.04c.13 0 .2-.06.2-.18l.06-.53c.11-1.08.56-1.99 1.37-2.71c.81-.73 1.76-1.09 2.86-1.09c1.09 0 2.05.36 2.86 1.09s1.27 1.63 1.37 2.71l.07.57q0 .18.18.18h1.67c.88 0 1.63.32 2.27.96s.96 1.39.96 2.27q0 1.275-.9 2.22c-.9.945-1.32.98-2.16 1.05c-.11 0-.17.06-.17.18v1.34c0 .11.06.17.17.17c.88-.02 1.67-.26 2.4-.72s1.3-1.05 1.71-1.8c.42-.75.62-1.56.62-2.44c0-.71-.14-1.37-.41-1.96c.76-.94 1.13-2.03 1.13-3.28c0-.71-.14-1.39-.41-2.04s-.65-1.2-1.12-1.67a5 5 0 0 0-1.66-1.11c-.65-.28-1.33-.41-2.04-.41c-1.51 0-2.78.55-3.81 1.66c-.79-.43-1.7-.64-2.73-.64c-1.41 0-2.66.44-3.75 1.31S5.7 10.73 5.4 12.09c-1.12.26-2.05.83-2.77 1.72c-.71.89-1.07 1.92-1.07 3.07m5.41 6.7c0 .18.05.36.16.53c.11.18.26.29.45.36s.4.05.61-.06c.22-.11.36-.29.44-.55l.25-1.05c.07-.21.05-.41-.07-.62a.88.88 0 0 0-.51-.42c-.25-.06-.47-.03-.67.08s-.32.3-.37.53l-.28.99c0 .05-.01.12-.01.21m1.31-4.72c0 .38.21.64.64.79c.22.08.43.06.64-.05s.34-.29.41-.53l.24-1.03c.07-.21.05-.41-.07-.62a.82.82 0 0 0-.51-.42c-.24-.06-.47-.04-.67.08s-.32.29-.37.52l-.3 1.02c0 .08-.01.16-.01.24m1.22 7.89c0 .16.06.33.17.5s.28.29.49.36c.01 0 .04 0 .1.01s.11.01.15.01c.14 0 .26-.02.37-.07c.19-.08.33-.27.41-.58l.27-.99c.07-.23.05-.45-.07-.65a.85.85 0 0 0-.51-.4a.78.78 0 0 0-.65.07c-.2.12-.34.29-.4.51l-.28 1.02c-.04.09-.05.16-.05.21m.46-22.07c0 .25.08.46.25.62l.66.65q.51.51 1.17 0a.87.87 0 0 0 .24-.61c0-.23-.08-.43-.24-.61l-.63-.66a.8.8 0 0 0-.6-.24c-.23 0-.43.08-.6.25c-.17.16-.25.36-.25.6m.89 17.28c0 .17.05.34.16.51s.26.28.47.35c.23.07.44.05.64-.05c.19-.1.33-.29.4-.56l.24-1.01c.07-.23.05-.45-.06-.65a.85.85 0 0 0-1.18-.33c-.2.12-.33.3-.37.53l-.28 1.03c-.02.03-.02.09-.02.18m2.78 1.72c.02.38.23.65.63.83l.25.04c.16 0 .32-.05.47-.16s.26-.27.32-.5l.29-1.01a.84.84 0 0 0-.09-.66c-.12-.2-.3-.33-.53-.37c-.21-.07-.41-.05-.62.07s-.34.29-.41.51l-.27 1.02c-.01.02-.01.05-.02.08s-.01.06-.02.08s0 .05 0 .07m1.4-4.76q0 .24.15.48c.1.16.25.27.45.32l.25.03c.19 0 .37-.06.52-.18s.24-.28.28-.47l.27-.99c.07-.24.05-.45-.07-.65a.78.78 0 0 0-.51-.39a.8.8 0 0 0-.64.06c-.2.11-.33.28-.39.5l-.3 1.06c0 .08-.01.16-.01.23m.33-9.86q.99-.96 2.4-.96c.98 0 1.82.35 2.51 1.04s1.04 1.53 1.04 2.51c0 .56-.16 1.15-.47 1.76c-.96-.96-2.11-1.43-3.47-1.43h-.34a5.7 5.7 0 0 0-1.67-2.92m1.54-5.23a.82.82 0 0 0 .85.85a.82.82 0 0 0 .85-.85V1.81c0-.25-.08-.46-.24-.62S18 .95 17.75.95s-.45.08-.61.24s-.24.37-.24.62zm5.55 2.29c0 .25.08.45.23.61c.21.17.41.25.62.25c.19 0 .38-.08.59-.25l1.43-1.43q.24-.27.24-.63t-.24-.6c-.16-.16-.36-.24-.59-.24s-.43.08-.61.24L22.68 5.5c-.15.18-.23.38-.23.62m.79 11.83c0 .23.09.44.26.63l.62.64c.21.21.41.31.62.31c.19 0 .39-.1.58-.31c.18-.18.27-.39.26-.61a.87.87 0 0 0-.26-.6l-.65-.66a.78.78 0 0 0-.57-.24c-.24 0-.44.08-.61.25c-.16.16-.25.36-.25.59m1.47-6.31c0 .22.08.42.24.58s.36.24.58.24h2.04c.26 0 .47-.08.63-.23c.16-.16.24-.35.24-.59c0-.25-.08-.46-.25-.62a.86.86 0 0 0-.62-.24h-2.04c-.23 0-.43.08-.59.25c-.15.17-.23.38-.23.61"/></svg></span>
<span class="wx wx-snow-showers"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M1.58 16.93c0 .86.21 1.67.64 2.41c.42.74 1 1.34 1.74 1.79c.73.45 1.54.69 2.4.71c.11 0 .17-.06.17-.17v-1.33c0-.12-.06-.19-.17-.19c-.85-.04-1.58-.38-2.18-1.02s-.9-1.37-.9-2.21c0-.82.28-1.54.85-2.16c.57-.61 1.26-.97 2.1-1.07l.53-.06c.12 0 .18-.06.18-.19l.08-.51c.11-1.09.56-2 1.36-2.73s1.75-1.09 2.85-1.09c1.09 0 2.04.36 2.85 1.09q1.23 1.095 1.38 2.7l.07.58c0 .11.06.17.17.17h1.61q1.35 0 2.31.96c.64.64.96 1.4.96 2.29c0 .84-.3 1.57-.9 2.21c-.6.63-1.33.97-2.17 1.02c-.12 0-.19.06-.19.19v1.33c0 .11.06.17.19.17c1.33-.04 2.45-.54 3.38-1.5s1.39-2.09 1.39-3.41c0-.76-.14-1.43-.43-2.03c.75-.93 1.15-2.03 1.15-3.28c0-.94-.23-1.81-.7-2.61s-1.11-1.44-1.91-1.91s-1.68-.7-2.62-.7c-1.54 0-2.83.58-3.87 1.73c-.81-.44-1.71-.66-2.69-.66c-1.41 0-2.65.44-3.74 1.31s-1.78 1.99-2.09 3.34c-1.12.28-2.03.86-2.74 1.75c-.71.9-1.06 1.92-1.06 3.08m6.34 4.05c0 .24.08.44.24.61s.35.25.59.25c.23 0 .43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24c-.23 0-.43.08-.59.24s-.24.36-.24.58m0 3.63q0 .315.24.57c.18.16.37.24.58.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23a.84.84 0 0 0-.59.23c-.14.15-.22.35-.22.59M9.97 4.68c0 .24.08.44.24.59l.66.66c.16.16.34.25.53.25c.21.03.41-.04.61-.22q.3-.27.3-.63c0-.24-.08-.46-.24-.64l-.64-.61a.73.73 0 0 0-.58-.25c-.25 0-.46.08-.63.25c-.17.16-.25.36-.25.6M11.1 22.9q0 .33.24.6c.16.16.36.24.58.24q.36 0 .6-.24c.24-.24.25-.36.25-.6c0-.23-.08-.43-.25-.6s-.37-.25-.6-.25s-.42.08-.58.25s-.24.37-.24.6m0-3.6c0 .23.08.42.24.58s.36.24.58.24q.36 0 .6-.24c.17-.16.25-.35.25-.59c0-.23-.08-.43-.25-.59s-.37-.24-.6-.24s-.42.08-.58.24s-.24.37-.24.6m0 7.26q0 .33.24.57c.17.17.36.25.58.25c.24 0 .44-.08.6-.23c.17-.16.25-.35.25-.59s-.08-.44-.25-.6a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25q-.24.255-.24.6m3.22-5.58c0 .24.08.44.24.61s.36.25.59.25s.43-.08.59-.25s.24-.37.24-.61c0-.23-.08-.42-.24-.58s-.35-.24-.59-.24s-.43.08-.59.24s-.24.36-.24.58m0 3.63c0 .21.08.4.23.57q.27.24.6.24c.24 0 .43-.08.59-.23c.16-.16.23-.35.23-.58c0-.24-.08-.43-.24-.59a.78.78 0 0 0-.59-.23q-.36 0-.6.24c-.14.15-.22.35-.22.58m.98-15.55c.69-.66 1.51-.99 2.47-.99c.97 0 1.8.35 2.48 1.04c.69.69 1.03 1.53 1.03 2.49c0 .62-.17 1.24-.51 1.84c-.95-.96-2.11-1.44-3.47-1.44h-.32q-.45-1.755-1.68-2.94m1.6-5.22c0 .23.08.43.25.58s.37.23.61.23s.43-.08.59-.23c.16-.16.23-.35.23-.58V1.8c0-.24-.08-.44-.24-.61S18 .94 17.77.94s-.43.09-.6.26s-.26.37-.26.6v2.04zm5.52 2.27c0 .23.08.43.25.59c.15.16.34.24.56.26s.43-.07.62-.26l1.43-1.43c.18-.18.26-.38.26-.61c0-.24-.09-.44-.26-.61a.82.82 0 0 0-.6-.25c-.22 0-.41.08-.58.25l-1.43 1.46c-.17.16-.25.36-.25.6m.8 11.8c0 .25.08.46.24.62l.64.63c.24.16.46.24.64.24c.21 0 .39-.09.56-.26s.25-.38.25-.61s-.09-.42-.26-.58l-.62-.65c-.18-.16-.38-.24-.61-.24s-.43.08-.59.25c-.17.16-.25.36-.25.6m1.45-6.31c0 .24.09.43.26.59c.17.18.38.27.62.27h2.02c.23 0 .43-.08.6-.25s.25-.37.25-.61s-.08-.44-.25-.6s-.37-.25-.6-.25h-2.02c-.24 0-.44.08-.62.25s-.26.37-.26.6"/></svg></span>
<span class="wx wx-thunder"><svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 30 30"><path fill="currentColor" d="M4.63 16.91q0 1.665.99 2.97c.99 1.305 1.52 1.47 2.58 1.79l-.66 1.68c-.03.14.02.22.14.22h2.13l-.98 4.3h.28l3.92-5.75c.04-.04.04-.09.01-.14s-.08-.07-.15-.07h-2.18l2.48-4.64c.07-.14.02-.22-.14-.22h-2.94c-.09 0-.17.05-.23.15l-1.07 2.87c-.71-.18-1.3-.57-1.77-1.16s-.7-1.26-.7-2.01c0-.83.28-1.55.85-2.17c.57-.61 1.27-.97 2.1-1.07l.53-.07c.13 0 .2-.06.2-.18l.07-.51c.11-1.08.56-1.99 1.37-2.72s1.76-1.1 2.85-1.1s2.04.37 2.85 1.1c.82.73 1.28 1.64 1.4 2.72l.07.58c0 .11.06.17.18.17h1.6c.91 0 1.68.32 2.32.95s.97 1.4.97 2.28c0 .85-.3 1.59-.89 2.21s-1.33.97-2.2 1.04c-.13 0-.2.06-.2.18v1.37c0 .11.07.17.2.17c1.33-.04 2.46-.55 3.39-1.51s1.39-2.11 1.39-3.45c0-.9-.22-1.73-.67-2.49a4.9 4.9 0 0 0-1.81-1.8c-.77-.44-1.6-.66-2.5-.66h-.31c-.33-1.33-1.04-2.42-2.11-3.26s-2.3-1.27-3.68-1.27c-1.41 0-2.67.44-3.76 1.31s-1.79 1.99-2.1 3.36c-1.11.26-2.02.83-2.74 1.73s-1.08 1.95-1.08 3.1m8.14 9.71c0 .39.19.65.58.77c.01 0 .05 0 .11.01s.11.01.14.01c.17 0 .33-.05.49-.15s.27-.26.32-.48l2.25-8.69c.06-.24.04-.45-.07-.65a.83.83 0 0 0-.5-.39l-.26-.03c-.16 0-.32.05-.47.15a.74.74 0 0 0-.31.45l-2.26 8.72c-.01.1-.02.19-.02.28m4.16-3.06c0 .13.03.26.1.38c.14.22.31.37.51.44c.11.03.21.05.3.05s.2-.02.32-.08q.315-.135.42-.57l1.44-5.67c.03-.14.05-.23.05-.27c0-.15-.05-.3-.16-.45s-.26-.26-.46-.32l-.26-.03c-.17 0-.33.05-.47.15a.82.82 0 0 0-.3.45l-1.46 5.7c0 .02 0 .05-.01.11c-.02.05-.02.08-.02.11"/></svg></span>
        </span>
        <p class="t roman">{{forecast.3.temp}}</p>
      </div>
      <p class="r sans">{{forecast.3.rain}}</p>
    </div>
      </div>
    </div>
    <div class="comp-plate comp-cal">
  <span class="comp-mark"><svg viewBox="0 0 96 96" fill="none" aria-hidden="true">
<path d="M32 8V20" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M64 8V20" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M20 12H76C80.4183 12 84 15.5817 84 20V76C84 80.4183 80.4183 84 76 84H20C15.5817 84 12 80.4183 12 76V20C12 15.5817 15.5817 12 20 12Z" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M12 36H84" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
</svg></span>
  <span class="comp-rule"></span>
  <div class="comp-times sans">
    <p>{{event.1.time}}</p>
    <p>{{event.2.time}}</p>
    <p>{{event.3.time}}</p>
  </div>
  <div class="comp-titles sans">
    <p>{{event.1.title}}</p>
    <p>{{event.2.title}}</p>
    <p>{{event.3.title}}</p>
  </div>
    </div>
  </div>
</div>`;


const MARGIN = `<style>
  .block { position: absolute; left: 72px; bottom: 88px; color: #fff; font-family: Palatino, "Palatino Linotype", Georgia, serif; text-shadow: 0 10px 28px rgba(0,0,0,.4); }
  .weekday { margin: 0; letter-spacing: .22em; text-transform: uppercase; font-family: system-ui, sans-serif; font-size: 34px; }
  .day { margin: 8px 0 0; font-size: 260px; line-height: .82; font-weight: 500; }
  .month { margin: 12px 0 0; font-size: 48px; }
</style>
<div class="block">
  <p class="weekday">{{weekday}}</p>
  <p class="day">{{day}}</p>
  <p class="month">{{month}} {{year}}</p>
</div>`;

const FORECAST = `<style>
  .sheet { position: absolute; left: 48px; right: 48px; bottom: 48px; padding: 36px 40px 32px; background: rgba(243,240,234,.94); color: #1b242a; font-family: system-ui, sans-serif; }
  .today { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; }
  .k { letter-spacing: .16em; text-transform: uppercase; font-size: 24px; }
  .temp { margin: 8px 0; font-family: Palatino, "Palatino Linotype", Georgia, serif; font-size: 132px; line-height: .8; }
  .place { text-align: right; font-size: 32px; }
  .region { display: block; }
  .region:empty { display: none; }
  .days { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; margin-top: 28px; }
  .days div { border-top: 1px solid rgba(27,36,42,.16); padding-top: 14px; }
  .days strong { display: block; margin: 6px 0; font-size: 40px; font-weight: 560; }
</style>
<div class="sheet">
  <div class="today">
    <div>
      <div class="k">{{weekday}} · {{condition}}</div>
      <div class="temp">{{temp}}</div>
      <div>Rain {{rain}} · {{low}} to {{high}}</div>
    </div>
    <div class="place"><span class="city">{{city}}</span><span class="region">{{region}}</span></div>
  </div>
  <div class="days">
    <div><div class="k">{{forecast.1.weekday}}</div><strong>{{forecast.1.temp}}</strong>{{forecast.1.condition}} · {{forecast.1.rain}}</div>
    <div><div class="k">{{forecast.2.weekday}}</div><strong>{{forecast.2.temp}}</strong>{{forecast.2.condition}} · {{forecast.2.rain}}</div>
    <div><div class="k">{{forecast.3.weekday}}</div><strong>{{forecast.3.temp}}</strong>{{forecast.3.condition}} · {{forecast.3.rain}}</div>
  </div>
</div>`;

const FIELD = `<style>
  .col { position: absolute; top: 72px; left: 64px; display: grid; gap: 28px; color: #fff; font-family: system-ui, sans-serif; text-shadow: 0 8px 24px rgba(0,0,0,.45); }
  .k { letter-spacing: .18em; text-transform: uppercase; font-size: 24px; opacity: .8; }
  .v { margin: 4px 0 0; font-family: Palatino, "Palatino Linotype", Georgia, serif; font-size: 52px; line-height: 1; }
  .event:has(.v:empty) { display: none; }
</style>
<div class="col">
  <div><div class="k">{{weekday}}</div><p class="v">{{day}} {{month.short}} {{year}}</p></div>
  <div><div class="k">Place</div><p class="v">{{city}}</p></div>
  <div><div class="k">Weather</div><p class="v">{{temp}} {{condition}}</p></div>
  <div class="event"><div class="k">{{event.1.time}}</div><p class="v">{{event.1.title}}</p></div>
  <div class="event"><div class="k">{{event.2.time}}</div><p class="v">{{event.2.title}}</p></div>
  <div class="event"><div class="k">{{event.3.time}}</div><p class="v">{{event.3.title}}</p></div>
</div>`;

export const BUILTINS: BuiltinTemplate[] = [
  { id: "tiles", name: "Tiles", note: "Day, Weather and Calendar tile", html: TILES },
  { id: "margin", name: "Margin", note: "Weekday, day, and month.", html: MARGIN },
  { id: "forecast", name: "Forecast", note: "Today’s weather and three days.", html: FORECAST },
  { id: "field", name: "Field notes", note: "Date, place, weather, and up to three appointments.", html: FIELD },
];

export const OVERLAY_EXAMPLE = `<style>
  .day {
    position: absolute;
    left: 64px;
    bottom: 72px;
    margin: 0;
    color: white;
    font-family: Palatino, "Palatino Linotype", Georgia, serif;
    font-size: 200px;
    line-height: 0.8;
    text-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
  }
</style>
<p class="day">{{day}}</p>`;
