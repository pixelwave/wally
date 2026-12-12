import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, Heart, Image, LayoutTemplate, LogOut, Settings, SquareDimensions, type LucideIcon } from "lucide-react";
import wideLogo from "./brand/logo-color-wide.svg";
import squareLogo from "./brand/logo-color.svg";
import Frame from "./Frame";
import DatabasePage from "./DatabasePage";
import ImagesPage from "./ImagesPage";
import SettingsPage from "./SettingsPage";
import TemplatesPage from "./TemplatesPage";
import { addDays, isoDate, loadLibrary, mondayOnOrBefore, overlayActive, peekLibrary, portalDay, portalWeek, seedLibrary, type Library, type PortalDay } from "./library";
import OverlayLayer from "./OverlayLayer";
import { chargeTone } from "./charge";
import { formatWhen, pullTimeOf, schedule } from "./frame-clock";
import { BUILTINS, loadValueMap, overlayMarkup, sampleValues, type OverlayValues } from "./overlay";
import { applyAppearance, readPortalSettings, syncPortalSettings } from "./portal-settings";
import wideLogoNight from "./brand/logo-color-wide-night.svg";
import squareLogoNight from "./brand/logo-color-night.svg";

type Page = "dashboard" | "images" | "templates" | "settings" | "documentation" | "login";

const AUTH_KEY = "wally-signed-in";

const NAV: { id: Exclude<Page, "login">; label: string; hash: string; icon: LucideIcon }[] = [
  { id: "dashboard", label: "Dashboard", hash: "#/", icon: SquareDimensions },
  { id: "images", label: "Images", hash: "#/images", icon: Image },
  { id: "templates", label: "Overlays", hash: "#/templates", icon: LayoutTemplate },
  { id: "settings", label: "Settings", hash: "#/settings", icon: Settings },
];

const EMPTY_DAY = "week/no-image.svg";

type DayView = "now" | "next";
type WeekView = "this" | "next";

function dayImage(day: PortalDay) {
  return day.src || EMPTY_DAY;
}

function WeekThumb({ day, frozen }: { day: PortalDay; frozen: boolean }) {
  const fallback = dayImage(day);
  const preferred = frozen ? `/assembled/${day.iso}.jpg` : fallback;
  const [failed, setFailed] = useState<string | null>(null);
  const src = failed === preferred ? fallback : preferred;
  return (
    <img
      className="thumb"
      src={src}
      alt=""
      onError={() => {
        if (preferred !== fallback) setFailed(preferred);
      }}
    />
  );
}

function monthLabel(days: PortalDay[], index: number) {
  if (index === 0 || days[index].monthName !== days[index - 1].monthName) return days[index].monthName;
  return "";
}

function ViewSwitch<T extends string>({
  value,
  onChange,
  label,
  options,
}: {
  value: T;
  onChange: (view: T) => void;
  label: string;
  options: { id: T; label: string }[];
}) {
  return (
    <div className="switch" role="radiogroup" aria-label={label}>
      {options.map((item) => (
        <button key={item.id} type="button" role="radio" aria-checked={value === item.id} className={value === item.id ? "is-on" : undefined} onClick={() => onChange(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function MonthRow({ days }: { days: PortalDay[] }) {
  return (
    <div className="week-months">
      {days.map((day, index) => {
        const label = monthLabel(days, index);
        return (
          <span key={day.weekday} className={label ? "month-label" : "month-label is-empty"}>
            {label}
          </span>
        );
      })}
    </div>
  );
}

function dateFromIso(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function overlayMarkupFor(library: Library, day: PortalDay, weather: Record<string, OverlayValues>) {
  if (!day.id || !day.src || !overlayActive(library.overlay, library.overlayOn, library.overlayOff, day.id)) return null;
  const html = library.overlay.html.trim() || BUILTINS.find((item) => item.id === library.overlay.templateId)?.html || "";
  if (!html) return null;
  return overlayMarkup(html, weather[day.iso] ?? sampleValues(dateFromIso(day.iso)));
}

function WeekRow({ days, today }: { days: PortalDay[]; today: string }) {
  return (
    <ol>
      {days.map((day, index) => {
        const label = monthLabel(days, index);
        return (
          <li key={day.iso} className={day.current ? "is-current" : undefined}>
            <span className={label ? "month-label" : "month-label is-empty"}>{label}</span>
            <span className="week-thumb">
              <WeekThumb day={day} frozen={day.iso < today} />
            </span>
            <span className="weekday">{day.weekday}</span>
            <span className="date">{day.date}</span>
          </li>
        );
      })}
    </ol>
  );
}

function pageFromHash(hash: string): Page {
  if (hash.startsWith("#/login")) return "login";
  if (hash.startsWith("#/images")) return "images";
  if (hash.startsWith("#/templates")) return "templates";
  if (hash.startsWith("#/settings") || hash.startsWith("#/database")) return "settings";
  if (hash.startsWith("#/documentation")) return "documentation";
  return "dashboard";
}

function Footer() {
  return (
    <footer className="site-foot">
      <div className="foot-inner">
        <span>© 2026 WALLY. All rights reserved.</span>
        <a href="https://github.com/pixelwave/wally" target="_blank" rel="noopener noreferrer">
          <BookOpen size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>Documentation</span>
        </a>
        <a href="https://donate.p-wave.de">
          <Heart size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>SUPPORT</span>
        </a>
        <a className="studio" href="https://p-wave.de">
          <span>pixelWAVE STUDIOS</span>
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path fill="currentColor" d="M10.256 4.688 11.216 5.648 4.976 11.904 4 10.928 10.256 4.688ZM10.56 10.944V5.344H4.96L6.304 4H11.904V9.6L10.56 10.944Z" />
          </svg>
        </a>
      </div>
    </footer>
  );
}

function Shell({ page, onLogout, children }: { page: Page; onLogout: () => void; children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [page]);

  useEffect(() => {
    if (!open) return;
    const query = window.matchMedia("(max-width: 820px)");
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onChange = () => {
      if (!query.matches) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    query.addEventListener("change", onChange);
    const previous = document.body.style.overflow;
    if (query.matches) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      query.removeEventListener("change", onChange);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const headerClass = ["top", scrolled ? "is-scrolled" : "", open ? "is-open" : ""].filter(Boolean).join(" ");

  return (
    <>
      <header className={headerClass}>
        <div className="top-inner">
          <a className="brand" href="#/" onClick={() => setOpen(false)}>
            <img className="brand-lockup brand-day" src={wideLogo} alt="Wally" />
            <img className="brand-lockup brand-night" src={wideLogoNight} alt="Wally" />
          </a>
          <nav className="nav" aria-label="Portal">
            {NAV.map((item) => (
              <a key={item.id} href={item.hash} aria-current={page === item.id ? "page" : undefined}>
                {item.label}
              </a>
            ))}
          </nav>
          <button type="button" className="logout" onClick={onLogout} aria-label="Log out">
            <LogOut size={18} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={open}
            aria-controls="portal-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((value) => !value)}
          >
            <span />
            <span />
          </button>
        </div>
      </header>
      <div className={open ? "menu-sheet is-open" : "menu-sheet"} id="portal-menu">
        <nav aria-label="Portal" onClick={() => setOpen(false)}>
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <a key={item.id} href={item.hash} aria-current={page === item.id ? "page" : undefined}>
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                {item.label}
              </a>
            );
          })}
        </nav>
        <button type="button" className="sheet-signout" onClick={onLogout}>
          <LogOut size={18} strokeWidth={1.75} aria-hidden="true" />
          Sign out
        </button>
      </div>
      <main className="page">{children}</main>
      <Footer />
    </>
  );
}

function pulledSince(lastPoll: string | undefined, packedAt: string | null) {
  if (!lastPoll || !packedAt) return false;
  const poll = Date.parse(lastPoll);
  const packed = Date.parse(packedAt);
  return Number.isFinite(poll) && Number.isFinite(packed) && poll >= packed;
}

function statusLine(dayView: DayView, hasPicture: boolean, lastPoll: string | undefined, packedAt: string | null) {
  if (dayView === "next") return hasPicture ? "Tomorrow’s picture is ready for the frame." : "Tomorrow has no image assigned.";
  if (!hasPicture) return "Today has no image assigned.";
  return pulledSince(lastPoll, packedAt) ? "Today’s picture is already on the frame." : "Today’s picture is ready for the frame.";
}

function ChargeBattery({ percent }: { percent: number | null }) {
  const level = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <svg className="count-battery" viewBox="0 0 36 18" aria-hidden="true">
      <rect x="1" y="1" width="30" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.75" />
      <rect x="31.5" y="5.5" width="3.2" height="7" rx="0.8" fill="currentColor" />
      {percent !== null && level > 0 ? <rect x="3.5" y="3.5" width={(25 * level) / 100} height="11" rx="1" fill={chargeTone(level)} /> : null}
    </svg>
  );
}

function FrameMark() {
  return (
    <svg className="frame-mark" viewBox="102 46 311.688 311.688" aria-hidden="true">
      <path fill="currentColor" d="M121.48 338.208H394.208V65.4805H121.48V338.208ZM413.688 347.948L413.676 348.449C413.423 353.43 409.43 357.423 404.449 357.676L403.948 357.688H111.74L111.239 357.676C106.259 357.423 102.265 353.43 102.013 348.449L102 347.948V55.7402C102 50.3609 106.361 46 111.74 46H403.948L404.449 46.0127C409.596 46.2735 413.688 50.5289 413.688 55.7402V347.948Z" />
      <path fill="currentColor" d="M313.261 238.787C316.983 234.598 323.464 234.405 327.428 238.366L394.208 305.109V338.208H250.053C247.687 336.431 246.156 333.602 246.156 330.415V318.019C246.156 315.635 247.031 313.333 248.615 311.551L313.261 238.787Z" />
      <path fill="currentColor" d="M203.254 199.832C206.976 195.64 213.461 195.447 217.425 199.411L356.221 338.207H121.48V291.926L203.254 199.832Z" />
      <circle cx="319.247" cy="151" r="35" fill="currentColor" />
    </svg>
  );
}

function Dashboard() {
  const [dayView, setDayView] = useState<DayView>("now");
  const [weekView, setWeekView] = useState<WeekView>("this");
  const [library, setLibrary] = useState<Library | null>(() => peekLibrary());
  const [todayDate, setTodayDate] = useState(() => new Date());
  const [weather, setWeather] = useState<Record<string, OverlayValues>>({});
  const [frame, setFrame] = useState<{ id?: string; battery?: number; timezone?: string; updateTime?: string; lastPoll?: string } | null>(null);
  const [packedAt, setPackedAt] = useState<string | null>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [portalReady, setPortalReady] = useState(0);

  useEffect(() => {
    let cancel = false;
    const refresh = () => {
      setTodayDate(new Date());
      void loadLibrary()
        .then((next) => {
          if (!cancel) setLibrary(next);
        })
        .catch(() => {
          if (!cancel) setLibrary((current) => current ?? seedLibrary());
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      cancel = true;
      window.removeEventListener("focus", refresh);
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    const pull = () => {
      setNow(new Date());
      void fetch("/api/device", { credentials: "include", cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { id?: string; battery?: number; timezone?: string; updateTime?: string; lastPoll?: string; packedAt?: string } | null) => {
          if (cancel) return;
          setFrame(data?.id ? { id: data.id, battery: data.battery, timezone: data.timezone, updateTime: data.updateTime, lastPoll: data.lastPoll } : null);
          setPackedAt(typeof data?.packedAt === "string" ? data.packedAt : null);
          setFrameLoaded(true);
        })
        .catch(() => {
          if (cancel) return;
          setFrame(null);
          setFrameLoaded(true);
        });
    };
    pull();
    const timer = window.setInterval(pull, 20000);
    return () => {
      cancel = true;
      window.clearInterval(timer);
    };
  }, []);

  const source = library ?? seedLibrary();
  const todayKey = isoDate(todayDate);
  const shown = portalDay(source, addDays(todayDate, dayView === "now" ? 0 : 1), todayKey);
  const thisWeek = portalWeek(source, mondayOnOrBefore(todayDate), todayKey, { hold: true });
  const nextWeek = portalWeek(source, addDays(mondayOnOrBefore(todayDate), 7), todayKey);
  const imageCount = source.pictures.filter((picture) => !source.trashed.includes(picture.id)).length;
  const scheduledCount = Object.keys(source.assigned).length;
  const markupFor = (day: PortalDay) => overlayMarkupFor(source, day, weather);
  const frameMarkup = markupFor(shown);
  const portal = readPortalSettings();
  void portalReady;
  const updateTime = frame?.updateTime ? pullTimeOf(frame.updateTime) : portal.updateTime;
  const nextUpdate = frame?.timezone ? schedule(now, updateTime, 24, frame.timezone) : null;
  const battery = typeof frame?.battery === "number" && Number.isFinite(frame.battery) ? Math.round(frame.battery) : null;

  useEffect(() => {
    void syncPortalSettings().then(() => setPortalReady((ready) => ready + 1));
  }, []);

  useEffect(() => {
    const dates = [...thisWeek, ...nextWeek].map((day) => dateFromIso(day.iso));
    let cancel = false;
    void loadValueMap(dates).then((map) => {
      if (!cancel) setWeather(map);
    });
    return () => {
      cancel = true;
    };
  }, [todayKey]);

  return (
    <>
      <section className="hero-band">
        <div className="hero">
          <div className="intro">
            <h1>Your daily view</h1>
            <p>{statusLine(dayView, Boolean(shown.src), frame?.lastPoll, packedAt)}</p>
            <ViewSwitch
              value={dayView}
              onChange={setDayView}
              label="Daily view"
              options={[
                { id: "now", label: "Now" },
                { id: "next", label: "Next" },
              ]}
            />
          </div>
          <figure className="preview">
            <Frame
              src={shown.preview || dayImage(shown)}
              fallback={dayImage(shown)}
              alt={`Assembled image for ${shown.weekday} ${shown.date}`}
              overlay={
                frameMarkup ? (
                  <span className="overlay">
                    <OverlayLayer markup={frameMarkup} />
                  </span>
                ) : null
              }
            />
          </figure>
          <aside className="today" key={dayView}>
            <p className="dow">{shown.weekday}</p>
            <p className="num">{shown.date}</p>
            <p className="month">
              {shown.monthName} {shown.year}
            </p>
          </aside>
        </div>
      </section>

      <section className="week" aria-label={weekView === "this" ? "This week" : "Next week"}>
        <header>
          <h2>{weekView === "this" ? "This week" : "Next week"}</h2>
          <ViewSwitch
            value={weekView}
            onChange={setWeekView}
            label="Week"
            options={[
              { id: "this", label: "This" },
              { id: "next", label: "Next" },
            ]}
          />
        </header>
        <MonthRow days={weekView === "this" ? thisWeek : nextWeek} />
        <div className="week-stage">
          <div className={weekView === "this" ? "is-shown" : "is-prev"}>
            <WeekRow days={thisWeek} today={todayKey} />
          </div>
          <div className={weekView === "next" ? "is-shown" : "is-next"}>
            <WeekRow days={nextWeek} today={todayKey} />
          </div>
        </div>
      </section>

      <section className="stats">
        <article>
          <h2>Image library</h2>
          <p className="stat">{imageCount}</p>
          <p className="stat-label">Images</p>
        </article>
        <article>
          <h2>Calendar</h2>
          <p className="stat">{scheduledCount}</p>
          <p className="stat-label">Scheduled</p>
        </article>
        <article>
          <h2>Frame status</h2>
          {frameLoaded && frame ? (
            <>
              <p className="count-row">
                <ChargeBattery percent={battery} />
                <span className="count-num">{battery === null ? "—" : `${battery}%`}</span>
              </p>
              {nextUpdate ? <p className="stat-label">Next update: {formatWhen(nextUpdate.upcoming, nextUpdate.zone, portal.hour12)}.</p> : null}
            </>
          ) : null}
          {frameLoaded && !frame ? (
            <>
              <span className="mark-slot">
                <FrameMark />
              </span>
              <p className="stat-label">No frame connected.</p>
            </>
          ) : null}
        </article>
      </section>
    </>
  );
}

function Empty({ kicker, title, body }: { kicker: string; title: string; body: string }) {
  return (
    <section className="empty">
      <p className="kicker">{kicker}</p>
      <h1>{title}</h1>
      <p>{body}</p>
    </section>
  );
}

function Login({ onSubmit, error }: { onSubmit: (password: string) => void; error: string }) {
  const [password, setPassword] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(password);
  }

  return (
    <main className="login">
      <form onSubmit={submit}>
        <img className="login-logo login-day" src={squareLogo} alt="Wally" />
        <img className="login-logo login-night" src={squareLogoNight} alt="Wally" />
        <p>Enter the portal password.</p>
        {error ? <p className="login-error">{error}</p> : null}
        <label>
          Password
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button className="button" type="submit">
          Sign in
        </button>
      </form>
    </main>
  );
}

export default function App() {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem(AUTH_KEY) === "1");
  const [page, setPage] = useState<Page>(() => (sessionStorage.getItem(AUTH_KEY) === "1" ? pageFromHash(window.location.hash) : "login"));
  const [databaseOpen, setDatabaseOpen] = useState(() => sessionStorage.getItem(AUTH_KEY) === "1" && window.location.hash.startsWith("#/database"));
  const [loginError, setLoginError] = useState("");

  useEffect(() => {
    const sync = () => applyAppearance(readPortalSettings().appearance);
    sync();
    if (sessionStorage.getItem(AUTH_KEY) === "1") void syncPortalSettings().then(sync);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [authed]);

  useEffect(() => {
    const onHash = () => {
      const next = pageFromHash(window.location.hash);
      if (sessionStorage.getItem(AUTH_KEY) !== "1") {
        setAuthed(false);
        setDatabaseOpen(false);
        setPage("login");
        if (next !== "login") window.location.hash = "#/login";
        return;
      }
      setDatabaseOpen(window.location.hash.startsWith("#/database"));
      setPage(next === "login" ? "dashboard" : next);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  async function signIn(password: string) {
    setLoginError("");
    let response: Response;
    try {
      response = await fetch("/api/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
    } catch {
      setLoginError("The portal could not be reached.");
      return;
    }
    if (response.status >= 500) {
      setLoginError("The portal could not be reached.");
      return;
    }
    if (!response.ok) {
      setLoginError("That password is not right.");
      return;
    }
    sessionStorage.setItem(AUTH_KEY, "1");
    setAuthed(true);
    window.location.hash = "#/";
    setPage("dashboard");
  }

  function signOut() {
    sessionStorage.removeItem(AUTH_KEY);
    setAuthed(false);
    setDatabaseOpen(false);
    window.location.hash = "#/login";
    setPage("login");
  }

  function closeDatabase() {
    setDatabaseOpen(false);
    if (window.location.hash.startsWith("#/database")) {
      window.location.hash = "#/settings";
      setPage("settings");
    }
  }

  if (!authed || page === "login") {
    return (
      <div className="login-screen">
        <Login onSubmit={signIn} error={loginError} />
        <Footer />
      </div>
    );
  }

  return (
    <>
    <Shell page={page} onLogout={signOut}>
      {page === "dashboard" ? <Dashboard /> : null}
      {page === "images" ? <ImagesPage /> : null}
      {page === "templates" ? <TemplatesPage /> : null}
      {page === "settings" ? <SettingsPage /> : null}
      {page === "documentation" ? (
        <Empty kicker="Documentation" title="Notes for the frame." body="Setup, the poll, and the image format will live here." />
      ) : null}
    </Shell>
    {databaseOpen ? <DatabasePage onClose={closeDatabase} /> : null}
    </>
  );
}
