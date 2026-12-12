import { Check, Copy, Database } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { FRAME_FACTORY, castShadow, loadLook, saveLook, type FrameLook } from "@wally/frame-look";
import grainH from "../public/frame/grain-blend-h.png";
import grainV from "../public/frame/grain-blend-v.png";
import "./settings-page.css";
import { chargeTone } from "./charge";
import { formatWhen, hoursOf, pullTimeOf, schedule } from "./frame-clock";
import { savePicturePlan } from "./library";
import { appearanceOf, applyAppearance, readPortalRecord, savePortalRecord, syncPortalSettings, type Appearance, type PortalRecord } from "./portal-settings";
import type { FrameEvent, FrameTrace } from "./FrameLog";
import releases from "../../../versions/releases.json";

const SETTINGS_KEY = "wally-settings";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const SWATCHES = [
  { name: "Walnut", color: "#826b59" },
  { name: "Oak", color: "#D5B281" },
  { name: "Black", color: "#333333" },
];
const ZONES: string[] = (() => {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const list = intl.supportedValuesOf?.("timeZone");
  return list?.length ? list : ["America/New_York", "America/Los_Angeles", "Europe/Berlin", "Europe/London", "UTC"];
})();

type Settings = {
  location: string;
  locationName: string;
  city: string;
  region: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  placeTimezone: string;
  hour12: boolean;
  weatherUrl: string;
  calendarUrl: string;
  randomIfEmpty: boolean;
  autoPopulate: boolean;
  customColors: (string | null)[];
  updateTime: string;
  intervalHours: number;
  appearance: Appearance;
};

type Place = {
  id: number;
  label: string;
  city: string;
  region: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone?: string;
};

const FACTORY: Settings = {
  location: "Manhattan, New York, United States",
  locationName: "",
  city: "",
  region: "",
  country: "",
  latitude: null,
  longitude: null,
  placeTimezone: "",
  hour12: false,
  weatherUrl: WEATHER_URL,
  calendarUrl: "",
  randomIfEmpty: false,
  autoPopulate: false,
  customColors: [null, null, null],
  updateTime: "01:00",
  intervalHours: 24,
  appearance: "day",
};

type FrameReport = {
  name?: string;
  id?: string;
  lastPoll?: string;
  battery?: number;
  firmware?: string;
  updateTime?: string;
  intervalHours?: number;
  timezone?: string;
  ip?: string;
  haKey?: string;
  state?: string;
  autoUpdate?: boolean;
  updateFirmware?: boolean;
  availableFirmware?: string;
  updateSkipped?: string;
  trace?: FrameTrace | null;
  events?: FrameEvent[];
  debug?: boolean;
};

function versionParts(value: string | undefined) {
  const match = /^([0-9]{4})\.([0-9]{1,2})\.([0-9]+)$/.exec(value || "");
  if (!match) return null;
  const parts = [match[1], match[2], match[3]];
  if (parts.some((part, index) => part !== String(Number(part)) || (index === 0 && part.length !== 4))) return null;
  const week = Number(match[2]);
  const release = Number(match[3]);
  if (week < 1 || week > 53 || release < 1) return null;
  return [Number(match[1]), week, release];
}

function versionNewer(left: string | undefined, right: string | undefined) {
  const newer = versionParts(left);
  if (!newer) return false;
  const older = versionParts(right);
  if (!older) return true;
  for (let index = 0; index < 3; index += 1) {
    if (newer[index] !== older[index]) return newer[index] > older[index];
  }
  return false;
}

function pullLabel(hour: number) {
  if (hour === 12) return "12 PM";
  return `${hour} AM`;
}

async function copyText(value: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("copy");
}

function zoneOf(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  try {
    Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return "";
  }
}

function formatPoll(iso: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "Not yet";
  const minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function readSettings(): Settings {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "") as Partial<Settings>;
    return {
      ...FACTORY,
      ...parsed,
      customColors: Array.from({ length: 3 }, (_, index) => parsed.customColors?.[index] ?? null),
      locationName: typeof parsed.locationName === "string" ? parsed.locationName : "",
      city: typeof parsed.latitude === "number" ? parsed.city || "" : "",
      region: typeof parsed.latitude === "number" ? parsed.region || "" : "",
      country: typeof parsed.latitude === "number" ? parsed.country || "" : "",
      latitude: typeof parsed.latitude === "number" ? parsed.latitude : null,
      longitude: typeof parsed.longitude === "number" ? parsed.longitude : null,
      placeTimezone: typeof parsed.latitude === "number" && typeof parsed.placeTimezone === "string" ? parsed.placeTimezone : "",
      intervalHours: Math.min(24, Math.max(1, Number(parsed.intervalHours) || FACTORY.intervalHours)),
      appearance: appearanceOf(parsed.appearance),
    };
  } catch {
    return FACTORY;
  }
}

function FramePreview({ color, grain, cast }: { color: string; grain: boolean; cast: string }) {
  return (
    <div className={`set-oak${grain ? " has-grain" : ""}`} style={{ ["--frame" as string]: color, ["--cast" as string]: cast }}>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <div key={side} className={`set-rail set-rail-${side}`} />
      ))}
      <div className="set-mat">
        <img src="templates/default-template.jpg" alt="" />
      </div>
    </div>
  );
}

function Toggle({ on, label, detail, onChange }: { on: boolean; label: string; detail?: string; onChange: (next: boolean) => void }) {
  return (
    <div className="toggle-row">
      <span>
        {label}
        {detail ? <p>{detail}</p> : null}
      </span>
      <button type="button" className={on ? "ios is-on" : "ios"} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
        <span />
      </button>
    </div>
  );
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings>(readSettings);
  const [look, setLook] = useState<FrameLook | null>(null);
  const [color, setColor] = useState(FRAME_FACTORY.color);
  const [grain, setGrain] = useState(FRAME_FACTORY.grain);
  const [frame, setFrame] = useState<FrameReport | null>(null);
  const [password, setPassword] = useState({ current: "", next: "" });
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [scheduleError, setScheduleError] = useState("");
  const [forgetting, setForgetting] = useState(false);
  const [forgetArmed, setForgetArmed] = useState(false);
  const [debug, setDebug] = useState(false);
  const [portalRelease, setPortalRelease] = useState<{ version: string; available: string; autoUpdate: boolean } | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [calendarNote, setCalendarNote] = useState("");
  const [zone, setZone] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [places, setPlaces] = useState<Place[]>([]);
  const [placesOpen, setPlacesOpen] = useState(false);
  const [customIndex, setCustomIndex] = useState<number | null>(null);
  const placeSeq = useRef(0);
  const colorPicker = useRef<HTMLInputElement>(null);
  const customIndexRef = useRef(0);
  const scheduleHold = useRef(false);
  const firmwareHold = useRef(false);
  const scheduleTimer = useRef(0);
  const scheduleToken = useRef(0);
  const frameEpoch = useRef(0);
  const frameRef = useRef<FrameReport | null>(null);
  frameRef.current = frame;

  useEffect(() => {
    let cancelled = false;
    const pull = () => {
      const epoch = frameEpoch.current;
      const token = scheduleToken.current;
      fetch("/api/device", { credentials: "include", cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: FrameReport | null) => {
          if (cancelled || epoch !== frameEpoch.current) return;
          if (data && typeof data.debug === "boolean") setDebug(data.debug);
          if (!data?.id) {
            setFrame(null);
            setForgetArmed(false);
            if (!scheduleHold.current) setZone("");
            return;
          }
          setFrame((current) => {
            if (!firmwareHold.current || !current) return data;
            return { ...data, autoUpdate: current.autoUpdate, updateFirmware: current.updateFirmware };
          });
          if (scheduleHold.current || token !== scheduleToken.current) return;
          const timezone = zoneOf(data.timezone);
          const updateTime = pullTimeOf(data.updateTime);
          setZone(timezone);
          setSettings((current) => ({
            ...current,
            updateTime,
            intervalHours: hoursOf(data.intervalHours),
          }));
        })
        .catch(() => undefined);
    };
    pull();
    const timer = window.setInterval(pull, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/portal-release", { credentials: "include", cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { version?: string; available?: string; autoUpdate?: boolean } | null) => {
        if (cancelled || !data || typeof data.version !== "string") return;
        setPortalRelease({ version: data.version, available: data.available || "", autoUpdate: data.autoUpdate !== false });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadLook().then((next) => {
      setLook(next);
      setColor(next.frame.color);
      setGrain(next.frame.grain);
    });
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    applyAppearance(settings.appearance);
  }, [settings.appearance]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const query = settings.location.trim();
    if (query.length < 2) {
      setPlaces([]);
      return;
    }
    const seq = ++placeSeq.current;
    const timer = window.setTimeout(() => {
      const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
      url.searchParams.set("name", query);
      url.searchParams.set("count", "6");
      url.searchParams.set("language", "en");
      void fetch(url)
        .then((response) => response.json())
        .then((body: { results?: { id: number; name: string; admin1?: string; country?: string; timezone?: string; latitude: number; longitude: number }[] }) => {
          if (seq !== placeSeq.current) return;
          setPlaces(
            (body.results ?? []).map((place) => ({
              id: place.id,
              label: [place.name, place.admin1, place.country].filter(Boolean).join(", "),
              city: place.name,
              region: place.admin1 ?? "",
              country: place.country ?? "",
              latitude: place.latitude,
              longitude: place.longitude,
              timezone: place.timezone,
            })),
          );
        })
        .catch(() => {
          if (seq === placeSeq.current) setPlaces([]);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [settings.location]);

  const plan = useMemo(() => (zone ? schedule(now, settings.updateTime, 24, zone) : null), [now, settings.updateTime, zone]);
  const pullHour = Number(pullTimeOf(settings.updateTime).slice(0, 2));
  const firmwareNewer = versionNewer(frame?.availableFirmware, frame?.firmware);

  const [weatherNote, setWeatherNote] = useState("");
  const urlsTouched = useRef(false);
  const hydrated = useRef(false);
  const portalTouched = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  function stage(next: Settings) {
    settingsRef.current = next;
    setSettings(next);
  }

  function commitPortal(next: Settings, tone?: PortalRecord["tilesTone"]) {
    portalTouched.current = true;
    stage(next);
    void savePortalRecord({
      location: next.location,
      locationName: next.locationName,
      city: next.city,
      region: next.region,
      country: next.country,
      latitude: next.latitude,
      longitude: next.longitude,
      placeTimezone: next.placeTimezone,
      hour12: next.hour12,
      appearance: next.appearance,
      customColors: next.customColors.map((color) => (color && /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : null)),
      tilesTone: tone ?? readPortalRecord().tilesTone,
    });
  }

  function saveWeather(url: string, force = false) {
    if (!force && !hydrated.current && !urlsTouched.current) return;
    const text = url.trim() || WEATHER_URL;
    setWeatherNote("");
    void fetch("/api/weather", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: text }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { error?: string; url?: string };
        if (!response.ok) {
          setWeatherNote(body.error || "That weather address could not be saved.");
          return;
        }
        if (typeof body.url === "string" && body.url) {
          setSettings((current) => (current.weatherUrl === body.url ? current : { ...current, weatherUrl: body.url! }));
        }
      })
      .catch(() => setWeatherNote("That weather address could not be saved."));
  }

  function saveCalendar(url: string, force = false) {
    if (!force && !hydrated.current && !urlsTouched.current) return;
    const text = url.trim();
    if (text && !/^https?:\/\//i.test(text) && !/^webcals?:\/\//i.test(text)) return;
    setCalendarNote("");
    void fetch("/api/calendar", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: text }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) {
          setCalendarNote(body.error || "That calendar could not be read.");
          return;
        }
        setCalendarNote(text ? "Public calendar linked." : "");
      })
      .catch(() => setCalendarNote("That calendar could not be read."));
  }

  useEffect(() => {
    let cancel = false;
    void (async () => {
      await syncPortalSettings();
      if (cancel || portalTouched.current || urlsTouched.current) return;
      const next = readSettings();
      const [calendarResponse, weatherResponse] = await Promise.all([
        fetch("/api/calendar", { credentials: "include", cache: "no-store" }),
        fetch("/api/weather", { credentials: "include", cache: "no-store" }),
      ]);
      if (cancel || portalTouched.current || urlsTouched.current) return;
      const calendar = calendarResponse.ok ? ((await calendarResponse.json()) as { url?: string }) : null;
      const weather = weatherResponse.ok ? ((await weatherResponse.json()) as { url?: string; stored?: boolean }) : null;
      const storedCalendar = typeof calendar?.url === "string" ? calendar.url.trim() : "";
      if (storedCalendar) next.calendarUrl = storedCalendar;
      else if (next.calendarUrl.trim()) saveCalendar(next.calendarUrl, true);
      if (typeof weather?.url === "string" && weather.url) next.weatherUrl = weather.url;
      if (weather && !weather.stored && !urlsTouched.current) saveWeather(next.weatherUrl || WEATHER_URL, true);
      try {
        const library = await loadLibrary();
        next.randomIfEmpty = library.randomIfEmpty;
        next.autoPopulate = library.autoPopulate;
      } catch {
        // The toggles stay as they are until the library can be read.
      }
      if (cancel || portalTouched.current || urlsTouched.current) return;
      hydrated.current = true;
      setSettings(next);
    })().catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, []);

  function savePlan(patch: { randomIfEmpty?: boolean; autoPopulate?: boolean }) {
    const previous = settings;
    const next = { ...settings, ...patch };
    setSettings(next);
    void savePicturePlan(next.randomIfEmpty, next.autoPopulate).then((saved) => {
      if (!saved) setSettings(previous);
    });
  }

  function commitPull(hour: number) {
    if (hour < 1 || hour > 12) return;
    const updateTime = `${String(hour).padStart(2, "0")}:00`;
    setSettings((current) => ({ ...current, updateTime }));
    pushSchedule(updateTime, zone);
  }

  function saveDebug(next: boolean) {
    setDebug(next);
    if (!next) setFrame((current) => (current ? { ...current, trace: null, events: [] } : current));
    void fetch("/api/device/debug", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ debug: next }),
    })
      .then((response) => {
        if (!response.ok) setDebug((current) => (current === next ? !next : current));
      })
      .catch(() => setDebug((current) => (current === next ? !next : current)));
  }

  function pushSchedule(updateTime: string, timezone: string) {
    if (!frameRef.current?.id) return;
    const token = ++scheduleToken.current;
    scheduleHold.current = true;
    window.clearTimeout(scheduleTimer.current);
    const payload: { updateTime: string; timezone?: string } = { updateTime };
    if (timezone) payload.timezone = timezone;
    scheduleTimer.current = window.setTimeout(() => {
      void fetch("/api/device/schedule", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then((response) => {
          setScheduleError(response.ok ? "" : "Could not save the schedule.");
        })
        .catch(() => setScheduleError("Could not save the schedule."))
        .finally(() => {
          if (scheduleToken.current === token) scheduleHold.current = false;
        });
    }, 350);
  }

  function saveFirmware(patch: { autoUpdate?: boolean; updateFirmware?: boolean }) {
    if (!frameRef.current?.id) return;
    firmwareHold.current = true;
    setFrame((current) => (current ? { ...current, ...patch } : current));
    void fetch("/api/device/firmware", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    })
      .then((response) => {
        setScheduleError(response.ok ? "" : "Could not save the firmware setting.");
      })
      .catch(() => setScheduleError("Could not save the firmware setting."))
      .finally(() => {
        firmwareHold.current = false;
      });
  }

  function copyKey() {
    const key = frameRef.current?.haKey;
    if (!key) return;
    void copyText(key)
      .then(() => {
        setKeyCopied(true);
        window.setTimeout(() => setKeyCopied(false), 1500);
      })
      .catch(() => setScheduleError("Could not copy the key."));
  }

  function forgetFrame() {
    if (!frameRef.current?.id || forgetting) return;
    if (!forgetArmed) {
      setForgetArmed(true);
      return;
    }
    setForgetting(true);
    setScheduleError("");
    window.clearTimeout(scheduleTimer.current);
    scheduleHold.current = false;
    scheduleToken.current += 1;
    frameEpoch.current += 1;
    void fetch("/api/device", { method: "DELETE", credentials: "include" })
      .then((response) => {
        if (!response.ok) throw new Error("forget");
        frameEpoch.current += 1;
        setFrame(null);
        setZone("");
        setForgetArmed(false);
        setSettings((current) => ({ ...current, updateTime: FACTORY.updateTime }));
      })
      .catch(() => {
        setScheduleError("Could not forget the frame.");
        setForgetArmed(false);
      })
      .finally(() => setForgetting(false));
  }

  function publishFrame(nextColor: string, nextGrain: boolean) {
    if (!look) return;
    const next = { ...look, frame: { color: nextColor, grain: nextGrain } };
    setLook(next);
    setColor(nextColor);
    setGrain(nextGrain);
    void saveLook(next);
  }

  function openCustom(index: number, currentColor: string | null) {
    customIndexRef.current = index;
    setCustomIndex(index);
    const input = colorPicker.current;
    if (!input) return;
    input.value = currentColor || color;
    input.click();
  }

  function onCustomColor(next: string) {
    const index = customIndexRef.current;
    publishFrame(next, grain);
    const customColors = [...settingsRef.current.customColors];
    customColors[index] = next;
    commitPortal({ ...settingsRef.current, customColors });
  }

  return (
    <div className="settings-page" style={{ ["--grain-h" as string]: `url(${grainH})`, ["--grain-v" as string]: `url(${grainV})` }}>
      <main className="settings-main">
        <h1>Settings</h1>

        <section className="card">
          <h2>General</h2>
          <form
            className="field"
            onSubmit={(event) => {
              event.preventDefault();
              void fetch("/api/password", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(password),
              }).then(async (response) => {
                if (response.status === 403) {
                  setNotice("The current password is not right.");
                  return;
                }
                if (!response.ok) {
                  setNotice("Choose a password of up to 128 characters.");
                  return;
                }
                setPassword({ current: "", next: "" });
                setPasswordOpen(false);
                setNotice("Password changed. The frame keeps the previous password until you enter the new one in setup.");
              }).catch(() => setNotice("The portal could not be reached."));
            }}
          >
            <div className="line-action">
              <span>Login password</span>
              <button
                className={passwordOpen ? "quiet" : "save"}
                type="button"
                onClick={() => {
                  if (passwordOpen) {
                    setPassword({ current: "", next: "" });
                    setPasswordOpen(false);
                    setNotice("");
                  } else {
                    setPasswordOpen(true);
                  }
                }}
              >
                {passwordOpen ? "Close" : "Change"}
              </button>
            </div>
            {passwordOpen ? (
              <>
                <input type="password" autoComplete="current-password" placeholder="Current password" value={password.current} onChange={(event) => setPassword({ ...password, current: event.target.value })} />
                <input type="password" autoComplete="new-password" placeholder="New password" value={password.next} onChange={(event) => setPassword({ ...password, next: event.target.value })} />
                <button className="save" type="submit">Change password</button>
                {notice ? <p className={notice === "The current password is not right." ? "hint is-error" : "hint"}>{notice}</p> : null}
              </>
            ) : null}
          </form>
          {!passwordOpen && notice ? <p className="hint">{notice}</p> : null}
          <div className="field place-field">
            <span>Location</span>
            <input
              value={settings.location}
              role="combobox"
              aria-expanded={placesOpen}
              aria-autocomplete="list"
              onFocus={() => setPlacesOpen(true)}
              onBlur={() => {
                window.setTimeout(() => setPlacesOpen(false), 150);
                commitPortal(settingsRef.current);
              }}
              onChange={(event) => {
                stage({
                  ...settings,
                  location: event.target.value,
                  city: "",
                  region: "",
                  country: "",
                  latitude: null,
                  longitude: null,
                  placeTimezone: "",
                });
                setPlacesOpen(true);
              }}
            />
            {placesOpen && places.length ? (
              <ul className="places" role="listbox">
                {places.map((place) => (
                  <li key={place.id}>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        commitPortal({
                          ...settings,
                          location: place.label,
                          city: place.city,
                          region: place.region,
                          country: place.country,
                          latitude: place.latitude,
                          longitude: place.longitude,
                          placeTimezone: place.timezone ?? "",
                        });
                        setPlacesOpen(false);
                      }}
                    >
                      {place.label}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <label className="field">
            Display name
            <input
              placeholder="City, Region, Country"
              value={settings.locationName}
              onChange={(event) => stage({ ...settings, locationName: event.target.value })}
              onBlur={() => commitPortal(settingsRef.current)}
            />
          </label>
          <p className="hint">Optional. Three comma-separated parts, same as the location. Weather still uses the location above.</p>
          <div className="line-action">
            <span>Time format</span>
            <div className="hours" role="radiogroup" aria-label="Time format">
              <button type="button" className={settings.hour12 ? "is-on" : undefined} onClick={() => commitPortal({ ...settings, hour12: true })}>12 hour</button>
              <button type="button" className={settings.hour12 ? undefined : "is-on"} onClick={() => commitPortal({ ...settings, hour12: false })}>24 hour</button>
            </div>
          </div>
          <label className="field">
            Weather provider URL
            <input
              value={settings.weatherUrl}
              onChange={(event) => setSettings({ ...settings, weatherUrl: event.target.value })}
              onBlur={(event) => saveWeather(event.target.value)}
            />
          </label>
          {weatherNote ? <p className="hint is-error">{weatherNote}</p> : null}
          <label className="field">
            Public calendar URL
            <span className="url-field">
              <input
                placeholder="Apple Calendar public link"
                value={settings.calendarUrl}
                onChange={(event) => {
                  urlsTouched.current = true;
                  setSettings({ ...settings, calendarUrl: event.target.value });
                }}
                onBlur={(event) => saveCalendar(event.target.value)}
              />
              {settings.calendarUrl.trim() ? (
                <button
                  type="button"
                  className="url-clear"
                  aria-label="Remove calendar link"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    urlsTouched.current = true;
                    setSettings({ ...settings, calendarUrl: "" });
                    saveCalendar("");
                  }}
                >
                  ×
                </button>
              ) : null}
            </span>
          </label>
          <p className={calendarNote && calendarNote !== "Public calendar linked." ? "hint is-error" : "hint"}>
            {calendarNote || "A public iCal link. In Apple Calendar, share the calendar, turn on Public Calendar, and paste that link."}
          </p>
          <Toggle on={settings.randomIfEmpty} label="Random if empty" detail="Picks a random available picture if none is assigned." onChange={(next) => savePlan({ randomIfEmpty: next })} />
          <Toggle on={settings.autoPopulate} label="Auto populate" detail="Assigns every pending picture now and they auto-rotate." onChange={(next) => savePlan({ autoPopulate: next })} />
        </section>

        <section className="card">
          <h2>Theme</h2>
          <div className="line-action">
            <span>Appearance</span>
            <div className="hours" role="radiogroup" aria-label="Appearance">
              {(["auto", "day", "night"] as const).map((mode) => (
                <button key={mode} type="button" className={settings.appearance === mode ? "is-on" : undefined} onClick={() => commitPortal({ ...settings, appearance: mode })}>
                  {mode === "auto" ? "Auto" : mode === "day" ? "Day" : "Night"}
                </button>
              ))}
            </div>
          </div>
          <div className="theme-layout">
            <FramePreview color={color} grain={grain} cast={look ? castShadow(look.cast) : "0 18px 28px rgba(70, 48, 28, 0.28)"} />
            <div className="theme-controls">
              <div className="palette">
                <div className="swatch-group">
                  <p className="swatch-label">Built in</p>
                  <div className="swatches">
                    {SWATCHES.map((swatch) => (
                      <button key={swatch.name} type="button" className={`named${color.toLowerCase() === swatch.color.toLowerCase() && customIndex === null ? " is-on" : ""}`} onClick={() => { setCustomIndex(null); publishFrame(swatch.color, grain); }}>
                        <span className="swatch" style={{ background: swatch.color }} />
                        {swatch.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="swatch-group">
                  <p className="swatch-label">Custom</p>
                  <div className="swatches">
                    {settings.customColors.map((swatch, index) => (
                      <button
                        key={index}
                        type="button"
                        className={customIndex === index ? "custom-slot is-on" : "custom-slot"}
                        style={swatch ? { background: swatch } : undefined}
                        aria-label={swatch ? `Custom color ${index + 1}` : `Custom color ${index + 1}`}
                        onClick={() => {
                          if (!swatch) {
                            openCustom(index, null);
                            return;
                          }
                          if (customIndex === index) {
                            openCustom(index, swatch);
                            return;
                          }
                          setCustomIndex(index);
                          publishFrame(swatch, grain);
                        }}
                      >
                        {swatch ? null : <img src="settings/empty-swatch.svg" alt="" />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <Toggle on={grain} label="Frame grain" onChange={(next) => publishFrame(color, next)} />
              <input ref={colorPicker} className="picker-hidden" type="color" aria-label="Custom frame color" onChange={(event) => onCustomColor(event.target.value)} />
            </div>
          </div>
        </section>

        <section className="card">
          <h2>Frame</h2>
          {frame ? (
            <>
              <dl className="device">
                <div><dt>Name</dt><dd>{frame.name}</dd></div>
                <div><dt>Frame ID</dt><dd>{frame.id}</dd></div>
                <div><dt>IP address</dt><dd>{frame.ip || "Waiting for the frame"}</dd></div>
                <div><dt>Last poll</dt><dd>{frame.lastPoll ? formatPoll(frame.lastPoll) : "Not yet"}</dd></div>
                <div>
                  <dt>Battery</dt>
                  <dd>
                    <span className="battery" aria-hidden="true"><span style={{ width: `${frame.battery ?? 0}%`, background: chargeTone(Math.round(frame.battery ?? 0)) }} /></span>
                    {frame.battery ?? 0}%
                  </dd>
                </div>
              </dl>
              <label className="field">
                Timezone
                <select
                  value={zone}
                  disabled={!zone}
                  onChange={(event) => {
                    const timezone = zoneOf(event.target.value);
                    if (!timezone) return;
                    setZone(timezone);
                    pushSchedule(settings.updateTime, timezone);
                  }}
                >
                  {zone ? null : <option value="">Waiting for the frame</option>}
                  {(zone && !ZONES.includes(zone) ? [zone, ...ZONES] : ZONES).map((item) => (
                    <option key={item} value={item}>{item.replaceAll("_", " ")}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                Daily pull
                <select aria-label="Daily pull hour" value={pullHour} onChange={(event) => commitPull(Number(event.target.value))}>
                  {Array.from({ length: 12 }, (_, index) => index + 1).map((hour) => (
                    <option key={hour} value={hour}>{pullLabel(hour)}</option>
                  ))}
                </select>
              </label>
              <p className="hint">
                {plan ? (
                  <>
                    The frame pulls once a day at this time.
                    <br />
                    Next update: {formatWhen(plan.upcoming, plan.zone, settings.hour12)}.
                  </>
                ) : (
                  "The frame sends its timezone after setup. Until then this stays locked."
                )}
              </p>
              {scheduleError ? <p className="schedule-error">{scheduleError}</p> : null}
              <div className="version">
                <p>Frame Firmware</p>
                <p className="version-meta">{frame.firmware ? `Version ${frame.firmware}` : "Waiting for the frame"}</p>
              </div>
              {firmwareNewer ? <p className="available">Version {frame.availableFirmware} is available.</p> : null}
              {firmwareNewer && frame.updateSkipped === "battery" ? (
                <p className="hint">The update was skipped because the battery was too low. The frame will try again on the next connection.</p>
              ) : null}
              <Toggle
                on={frame.autoUpdate !== false}
                label="Auto Update Firmware"
                onChange={(next) => saveFirmware({ autoUpdate: next })}
              />
              {firmwareNewer && frame.autoUpdate === false ? (
                frame.updateFirmware ? (
                  <div className="update-row">
                    <p className="hint">The frame will install it on the next connection.</p>
                    <button type="button" className="quiet" onClick={() => saveFirmware({ updateFirmware: false })}>Cancel</button>
                  </div>
                ) : (
                  <button type="button" className="save" onClick={() => saveFirmware({ updateFirmware: true })}>Update on next connection</button>
                )
              ) : null}
              <Toggle on={debug} label="Debug" onChange={saveDebug} />
              <div className="ha-row">
                <span>Home Assistant API Key</span>
                <div className="key">
                  <span>{frame.haKey || "Waiting for the frame"}</span>
                  {frame.haKey ? (
                    <button type="button" aria-label={keyCopied ? "Copied" : "Copy"} onClick={copyKey}>
                      {keyCopied ? <Check size={18} strokeWidth={1.75} /> : <Copy size={18} strokeWidth={1.75} />}
                    </button>
                  ) : null}
                </div>
              </div>
              <a className="flash-link" href="https://pixelwave.github.io/wally-firmware/" target="_blank" rel="noopener noreferrer">Flash Firmware</a>
              <div className="forget-row">
                <button type="button" className="forget" disabled={forgetting} onClick={forgetFrame}>
                  {forgetArmed ? "Forget this frame?" : "Forget Frame"}
                </button>
                {forgetArmed ? (
                  <button type="button" className="quiet" onClick={() => setForgetArmed(false)}>
                    Cancel
                  </button>
                ) : (
                  <p className="hint">Drops this board from the portal. It can connect again on its next pull.</p>
                )}
              </div>
            </>
          ) : (
            <>
              <a className="flash-link" href="https://pixelwave.github.io/wally-firmware/" target="_blank" rel="noopener noreferrer">Flash Firmware</a>
              <p className="hint">Connect and sync your WALLY to adjust settings.</p>
              <Toggle on={debug} label="Debug" onChange={saveDebug} />
            </>
          )}
        </section>

        <section className="card">
          <h2>Software</h2>
          <div className="versions">
            <div className="version">
              <p>Web Portal</p>
              <p className="version-meta">Version {portalRelease?.version || releases.web}</p>
            </div>
            {portalRelease && versionNewer(portalRelease.available, portalRelease.version) ? (
              <p className="available">Version {portalRelease.available} is available.</p>
            ) : null}
            <Toggle
              on={portalRelease?.autoUpdate !== false}
              label="Auto update"
              onChange={(next) => {
                setPortalBusy(true);
                void fetch("/api/portal-release", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ autoUpdate: next }),
                })
                  .then((response) => (response.ok ? response.json() : null))
                  .then((data: { version?: string; available?: string; autoUpdate?: boolean } | null) => {
                    if (data && typeof data.version === "string") {
                      setPortalRelease({ version: data.version, available: data.available || "", autoUpdate: data.autoUpdate !== false });
                    }
                  })
                  .finally(() => setPortalBusy(false));
              }}
            />
            {portalRelease && versionNewer(portalRelease.available, portalRelease.version) && portalRelease.autoUpdate === false ? (
              <button
                type="button"
                className="save"
                disabled={portalBusy}
                onClick={() => {
                  setPortalBusy(true);
                  void fetch("/api/portal-release", {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ update: true }),
                  }).then((response) => {
                    if (response.ok) window.location.reload();
                    else setPortalBusy(false);
                  });
                }}
              >
                Update now
              </button>
            ) : null}
            <a className="db-link" href="#/database">
              <Database size={16} strokeWidth={1.75} aria-hidden="true" />
              Open database
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
