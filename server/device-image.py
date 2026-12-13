#!/usr/bin/env python3
"""Serve today's 1200×1600 frame image for the ESP32.

Password is the portal development password. The firmware sends only a
password, not a username:

- Authorization: Bearer wally
- Authorization: Basic with an empty username and password wally
"""

import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie
from io import BytesIO
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlencode, urlsplit, urlunsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import calendar_ics
import image_store

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("WALLY_DATA", ROOT / "data"))
WEB = Path(os.environ.get("WALLY_WEB", ""))
LIBRARY = DATA / "library.json"
FRAME_LOOK = DATA / "frame.json"
PILL_LOOK = DATA / "pill.json"
FRAME_FACTORY = {
    "frame": {"color": "#826b59", "grain": True},
    "glass": {"enabled": True, "strength": 70, "angle": 118, "shift": 28},
    "segments": {"top": 0, "right": 0, "bottom": 0, "left": 0},
    "cast": {"x": 0, "y": 22, "blur": 28, "strength": 28, "color": "#46301c"},
}
PILL_FACTORY = {"alpha": 70, "blur": 15, "saturation": 100, "icon": 50, "iconHover": 100}
PILL_LIMITS = {"alpha": (0, 100), "blur": (0, 40), "saturation": (0, 200), "icon": (0, 100), "iconHover": (0, 100)}
WEEK = Path(os.environ.get("WALLY_WEEK", ROOT / "apps" / "web" / "public" / "week"))
UPLOADS = DATA / "uploads"
DEFAULT = Path(os.environ.get("WALLY_DEFAULT", ROOT / "apps" / "web" / "public" / "templates" / "default-template.jpg"))
PREPARED = DATA / "prepared" / "today.jpg"
PREPARED_W6P = DATA / "prepared" / "today.w6p"
STAMP = DATA / "prepared" / "stamp.json"
WIDTH = 1200
HEIGHT = 1600
HOST = os.environ.get("WALLY_HOST", "127.0.0.1")
PORT = int(os.environ.get("WALLY_PORT", "3361"))
DEVICES = DATA / "devices.json"
SESSIONS = DATA / "sessions.json"
PASSWORD_FILE = DATA / "portal.password"
PORTAL = os.environ.get("WALLY_PORTAL", "") == "1"
SCHEDULE = os.environ.get("WALLY_SCHEDULE", "") == "1"
SESSION_HOURS = 12
LOCK = threading.RLock()
OPEN_METEO_FORECAST = "https://api.open-meteo.com/v1/forecast"


def open_meteo_forecast(raw: str) -> str:
    """Only the Open-Meteo forecast address is accepted. The stored form has no query."""
    text = raw.strip() or OPEN_METEO_FORECAST
    parts = urlsplit(text)
    host = (parts.hostname or "").lower()
    path = parts.path.rstrip("/") or "/"
    if parts.scheme != "https" or parts.username or parts.password or host != "api.open-meteo.com" or path != "/v1/forecast":
        raise ValueError("Only the Open-Meteo forecast address is supported")
    return urlunsplit(("https", "api.open-meteo.com", "/v1/forecast", "", ""))


def _text(value: object, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return "".join(ch for ch in value if ch.isprintable() or ch == "\n").strip()[:limit]


LOOKS = ("balanced", "dynamic", "vivid", "soft", "grayscale")


def look_name(value: object) -> str:
    return value if isinstance(value, str) and value in LOOKS else "balanced"


def portal_record(raw: object) -> dict:
    data = raw if isinstance(raw, dict) else {}
    latitude = data.get("latitude")
    longitude = data.get("longitude")
    placed = isinstance(latitude, (int, float)) and isinstance(longitude, (int, float)) and not isinstance(latitude, bool) and not isinstance(longitude, bool)
    placed = placed and -90 <= float(latitude) <= 90 and -180 <= float(longitude) <= 180
    colors = data.get("customColors") if isinstance(data.get("customColors"), list) else []
    swatches = []
    for index in range(3):
        item = colors[index] if index < len(colors) else None
        swatches.append(item.lower() if isinstance(item, str) and len(item) == 7 and item.startswith("#") and all(ch in "0123456789abcdefABCDEF" for ch in item[1:]) else None)
    appearance = data.get("appearance")
    return {
        "location": _text(data.get("location"), 200),
        "locationName": _text(data.get("locationName"), 200),
        "city": _text(data.get("city"), 120) if placed else "",
        "region": _text(data.get("region"), 120) if placed else "",
        "country": _text(data.get("country"), 120) if placed else "",
        "latitude": float(latitude) if placed else None,
        "longitude": float(longitude) if placed else None,
        "placeTimezone": zone_value(data.get("placeTimezone")) or "" if placed else "",
        "hour12": data.get("hour12") is True,
        "appearance": appearance if appearance in ("auto", "day", "night") else "day",
        "customColors": swatches,
        "tilesTone": "night" if data.get("tilesTone") == "night" else "day",
        "defaultLook": look_name(data.get("defaultLook")),
    }


def template_slots(raw: object) -> list[dict] | None:
    if not isinstance(raw, list) or len(raw) != 5:
        return None
    slots = []
    for item in raw:
        if not isinstance(item, dict):
            return None
        ident = _text(item.get("id"), 80)
        if not ident.startswith("custom-") or not all(ch.isalnum() or ch == "-" for ch in ident):
            return None
        html = item.get("html") if isinstance(item.get("html"), str) else ""
        if len(html) > 200_000:
            return None
        slots.append({
            "id": ident,
            "name": _text(item.get("name"), 80),
            "description": _text(item.get("description"), 200),
            "html": html,
        })
    return slots
WAKE = threading.Event()
UPLOAD_NAME = re.compile(r"^[A-Za-z0-9_-]{1,80}\.jpg$")
IMAGE_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
STORE = image_store.open_store(DATA)
WEEKLY_VERSION = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
FRAME_ID = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
CLOCK = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
HA_KEY = re.compile(r"^[A-Za-z0-9+/]{16,256}={0,2}$")
PUBLIC_KEYS = (
    "name", "id", "battery", "firmware", "lastPoll", "updateTime", "timezone",
    "autoUpdate", "updateFirmware", "updateSkipped", "state", "haKey", "ip", "trace",
)
RELEASES_URL = "https://api.github.com/repos/pixelwave/wally-firmware/releases?per_page=100"
PORTAL_RELEASES_URL = "https://api.github.com/repos/pixelwave/wally/releases?per_page=100"
RELEASE_OK_TTL = 300
RELEASE_FAIL_TTL = 60
_release_lock = threading.Lock()
_release_cache = {"at": 0.0, "ok": False, "tag": None}
_portal_release_lock = threading.Lock()
_portal_release_cache = {"at": 0.0, "ok": False, "tag": None}


_login_failures: dict[str, tuple[int, float]] = {}


def login_blocked(ip: str) -> bool:
    count, until = _login_failures.get(ip, (0, 0.0))
    return count >= 8 and time.monotonic() < until


def login_failed(ip: str) -> None:
    count, until = _login_failures.get(ip, (0, 0.0))
    if time.monotonic() > until:
        count = 0
    count += 1
    _login_failures[ip] = (count, time.monotonic() + (900 if count >= 8 else 0))


def login_succeeded(ip: str) -> None:
    _login_failures.pop(ip, None)


def seed_defaults() -> None:
    """A new catalog leaves the shipped pictures unassigned. Later edits stay."""
    if STORE.meta_get("seeded") == "1":
        return
    if STORE.meta_get("auto_populate") is None:
        STORE.meta_set("auto_populate", "0")
    if STORE.meta_get("random_if_empty") is None:
        STORE.meta_set("random_if_empty", "0")
    STORE.meta_set("seeded", "1")


def portal_password() -> str:
    try:
        stored = PASSWORD_FILE.read_text().strip()
    except OSError:
        stored = ""
    if stored:
        return stored
    env = os.environ.get("WALLY_PORTAL_PASSWORD", "").strip()
    return env or "wally"


def save_password(password: str) -> None:
    PASSWORD_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = PASSWORD_FILE.with_suffix(".tmp")
    temp.write_text(password + "\n")
    temp.replace(PASSWORD_FILE)
    os.chmod(PASSWORD_FILE, 0o600)


def authorized(header: str | None) -> bool:
    if not header:
        return False
    scheme, _, rest = header.partition(" ")
    token = rest.strip()
    if scheme.lower() == "bearer" or not rest:
        candidate = token or scheme.strip()
        return hmac.compare_digest(candidate, portal_password())
    if scheme.lower() == "basic":
        try:
            decoded = base64.b64decode(token).decode()
        except Exception:
            return False
        _, separator, password = decoded.partition(":")
        candidate = password if separator else decoded
        return hmac.compare_digest(candidate, portal_password())
    return hmac.compare_digest(header.strip(), portal_password())


def zone_value(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    name = "".join(ch for ch in value.strip() if ch.isprintable())
    if not name or len(name) > 64 or name.startswith("/") or name.endswith("/") or "//" in name:
        return None
    for ch in name:
        if not (ch.isalnum() or ch in "_+-/"):
            return None
    try:
        ZoneInfo(name)
    except ZoneInfoNotFoundError:
        return None
    return name


def choose_zone(stored: str | None, pending: bool, requested: str | None) -> str:
    """A portal edit wins until the frame confirms it. Otherwise the frame's zone wins."""
    if pending and stored:
        return stored
    if requested:
        return requested
    if stored:
        return stored
    return "UTC"


def latest_report_unlocked() -> dict:
    """Caller holds LOCK. The frames table is the live device record."""
    return STORE.latest_frame() or {}


def active_zone_name(requested: str | None = None) -> str:
    """Caller holds LOCK."""
    report = latest_report_unlocked()
    stored = zone_value(report.get("timezone"))
    pending = report.get("timezonePending") is True and stored is not None
    return choose_zone(stored, pending, zone_value(requested))


def zoned_today(zone_name: str) -> str:
    return datetime.now(ZoneInfo(zone_name)).date().isoformat()


def assigned_source(zone_name: str = "UTC") -> tuple[Path, dict | None, str] | None:
    """Today's assigned picture, or None when the current packed frame should stay."""
    today = zoned_today(zone_name)
    library = STORE.export_library()
    pictures = library.get("pictures") if isinstance(library.get("pictures"), list) else []
    by_id = {item.get("id"): item for item in pictures if isinstance(item, dict) and isinstance(item.get("id"), str)}
    trashed = set(library.get("trashed") or [])
    assigned = library.get("assigned") if isinstance(library.get("assigned"), dict) else {}
    image_id = assigned.get(today)
    picture = by_id.get(image_id) if isinstance(image_id, str) and image_id not in trashed else None
    if not isinstance(picture, dict):
        return None
    style = picture.get("style") if isinstance(picture.get("style"), dict) else None
    for url in (picture.get("raw"), picture.get("src")):
        if not isinstance(url, str) or not url:
            continue
        if url.startswith("/"):
            found = STORE.file_for_url(url.split("?", 1)[0])
            if found and found.is_file():
                return found, style, image_id
        candidate = WEEK / Path(url).name
        if candidate.is_file():
            return candidate, style, image_id
    return None


def source_image(zone_name: str = "UTC") -> tuple[Path, dict | None, str]:
    found = assigned_source(zone_name)
    if found:
        return found
    if DEFAULT.is_file():
        return DEFAULT, None, ""
    raise FileNotFoundError("no frame source")


def source_path(zone_name: str = "UTC") -> Path:
    path, _style, _image_id = source_image(zone_name)
    return path


def default_look() -> str:
    raw = STORE.meta_get("portal")
    if not raw:
        return "balanced"
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return "balanced"
    if not isinstance(parsed, dict):
        return "balanced"
    return look_name(parsed.get("defaultLook"))


def tone_style(style: dict | None) -> dict | None:
    """A saved style wins. An empty picture uses the portal look. Balanced stays unset."""
    if isinstance(style, dict) and style:
        return style
    look = default_look()
    if look == "balanced":
        return None
    return {"preset": look}


def calendar_lines(day: str, zone_name: str) -> list[tuple[str, str]]:
    """Appointments for the day. Empty when no calendar is saved or the day has none."""
    url = (STORE.meta_get("calendar_url") or "").strip()
    if not url:
        return []
    try:
        found = calendar_ics.events_on(url, day, zone_name, 3)
    except ValueError as exc:
        print(f"Calendar skipped: {exc}", flush=True)
        return []
    return [(row["time"], row["title"]) for row in found]


FALLBACK_PLACE = {
    "city": "Manhattan",
    "region": "New York",
    "country": "United States",
    "latitude": 40.7831,
    "longitude": -73.9712,
    "timezone": "America/New_York",
    "displayName": "",
}
_forecast_lock = threading.Lock()
_forecast_cache: dict = {"at": 0.0, "key": None, "daily": None}


def forecast_place() -> dict:
    """The saved portal place. Without one, the same Manhattan default the portal uses."""
    raw = STORE.meta_get("portal")
    record = {}
    if raw:
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {}
        if isinstance(parsed, dict):
            record = portal_record(parsed)
    latitude = record.get("latitude")
    longitude = record.get("longitude")
    if latitude is None or longitude is None:
        return dict(FALLBACK_PLACE)
    return {
        "city": record.get("city") or "",
        "region": record.get("region") or "",
        "country": record.get("country") or "",
        "latitude": latitude,
        "longitude": longitude,
        "timezone": record.get("placeTimezone") or "UTC",
        "displayName": record.get("locationName") or "",
    }


def place_labels(place: dict) -> dict[str, str]:
    name = str(place.get("displayName") or "").strip()
    if name:
        parts = [part.strip() for part in name.split(",") if part.strip()]
        return {
            "city": parts[0] if parts else "",
            "region": parts[1] if len(parts) > 1 else "",
            "country": ", ".join(parts[2:]),
        }
    return {
        "city": str(place.get("city") or ""),
        "region": str(place.get("region") or ""),
        "country": str(place.get("country") or ""),
    }


def forecast_daily(place: dict) -> dict | None:
    url = (STORE.meta_get("weather_url") or "").strip() or OPEN_METEO_FORECAST
    key = (round(float(place["latitude"]), 4), round(float(place["longitude"]), 4), place.get("timezone") or "UTC", url)
    now = time.time()
    with _forecast_lock:
        if _forecast_cache["key"] == key and now - _forecast_cache["at"] < 600 and isinstance(_forecast_cache["daily"], dict):
            return _forecast_cache["daily"]
    query = urlencode({
        "latitude": place["latitude"],
        "longitude": place["longitude"],
        "timezone": place.get("timezone") or "UTC",
        "past_days": 7,
        "forecast_days": 16,
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    })
    request = urllib.request.Request(f"{url}?{query}", headers={"User-Agent": "Wally"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            body = json.loads(response.read().decode())
    except (OSError, urllib.error.URLError, json.JSONDecodeError, TimeoutError):
        return None
    daily = body.get("daily") if isinstance(body, dict) else None
    if not isinstance(daily, dict) or not daily.get("time"):
        return None
    with _forecast_lock:
        _forecast_cache["at"] = time.time()
        _forecast_cache["key"] = key
        _forecast_cache["daily"] = daily
    return daily


def forecast_values(day: str, events: list[tuple[str, str]] | None) -> dict[str, str]:
    import overlay_frame

    place = forecast_place()
    values = overlay_frame.overlay_values(day, events)
    values.update(place_labels(place))
    daily = forecast_daily(place)
    if daily is not None:
        overlay_frame.apply_daily(values, day, daily)
    return values


def render_pair(zone_name: str = "UTC") -> tuple[bytes, bytes, str]:
    """Week JPEG and packed frame for today's assigned picture."""
    import overlay_frame

    found = assigned_source(zone_name)
    if found is None:
        raise FileNotFoundError("no frame source")
    path, style, image_id = found
    packed_style = tone_style(style if isinstance(style, dict) else None)
    framed = image_store.frame_image(path, style if isinstance(style, dict) else None, image_store.PANEL_W, image_store.PANEL_H)
    week_jpeg = image_store.thumb_jpeg(framed)
    library = STORE.export_library()
    html = overlay_frame.overlay_html(library, image_id)
    if html:
        try:
            day = zoned_today(zone_name)
            events = calendar_lines(day, zone_name)
            framed = overlay_frame.paint_overlay(framed, html, day, events, forecast_values(day, events))
        except Exception as exc:
            print(f"Overlay skipped: {exc}", flush=True)
    return week_jpeg, image_store.pack_framed(framed, packed_style), image_id


def render(zone_name: str = "UTC") -> bytes:
    jpeg, _packed, _image_id = render_pair(zone_name)
    return jpeg


def render_w6p(zone_name: str = "UTC") -> bytes:
    _jpeg, packed, _image_id = render_pair(zone_name)
    return packed


def frame_signature(zone_name: str) -> str | None:
    """None when today has no picture. The calendar date is not part of the signature."""
    found = assigned_source(zone_name)
    if found is None:
        return None
    path, style, image_id = found
    stat = path.stat()
    library = STORE.export_library()
    overlay = library.get("overlay") if isinstance(library.get("overlay"), dict) else {}
    enabled = overlay.get("enabled") is not False
    forced_on = image_id in (library.get("overlayOn") or [])
    forced_off = image_id in (library.get("overlayOff") or [])
    day = zoned_today(zone_name)
    events = calendar_lines(day, zone_name)
    forecast = forecast_values(day, events)
    payload = json.dumps(
        {
            "image": image_id,
            "style": tone_style(style if isinstance(style, dict) else None),
            "path": str(path),
            "mtime_ns": stat.st_mtime_ns,
            "size": stat.st_size,
            "overlay": overlay,
            "overlayPainted": True,
            "overlayActive": bool(forced_on or (enabled and not forced_off)),
            "dither": "spectra6",
            "events": events,
            "forecast": {key: forecast.get(key) for key in ("city", "high", "low", "rain", "condition", "temp")},
        },
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def packed_file() -> Path:
    return STORE.assembled_dir / "today.w6p"


def collapse_packed() -> Path | None:
    """Keep a single assembled/today.w6p. Dated packed files are folded in, then removed."""
    STORE.assembled_dir.mkdir(parents=True, exist_ok=True)
    current = packed_file()
    dated = [path for path in STORE.assembled_dir.glob("*.w6p") if path.name != "today.w6p" and path.is_file()]
    if not current.is_file():
        donor = max(dated, key=lambda path: path.stat().st_mtime, default=None)
        if donor is None and PREPARED_W6P.is_file():
            donor = PREPARED_W6P
        if donor is not None:
            temp = current.with_suffix(".w6p.tmp")
            temp.write_bytes(donor.read_bytes())
            temp.replace(current)
            print(f"Kept packed frame as {current.name}", flush=True)
    for path in dated:
        path.unlink()
    if current.is_file() and not PREPARED_W6P.is_file():
        PREPARED_W6P.parent.mkdir(parents=True, exist_ok=True)
        temp = PREPARED_W6P.with_suffix(".w6p.tmp")
        temp.write_bytes(current.read_bytes())
        temp.replace(PREPARED_W6P)
    return current if current.is_file() else None


def plain_week_jpeg(image_id: str) -> bytes | None:
    """300×400 framed picture. No overlay, so trash cannot erase a past day."""
    found = STORE.frame_source(image_id, WEEK)
    if found is None:
        return None
    path, style = found
    framed = image_store.frame_image(path, style, image_store.PANEL_W, image_store.PANEL_H)
    return image_store.thumb_jpeg(framed)


def week_picture_ids(today: str) -> dict[str, str]:
    """Picture that belongs to each day from Monday through today."""
    library = STORE.export_library()
    start = image_store._week_start(today)
    found: dict[str, str] = {}
    with STORE.lock:
        rows = STORE.conn.execute(
            "SELECT day, picture_id FROM assemblies WHERE day >= ? AND day <= ?",
            (start, today),
        ).fetchall()
    for day, image_id in rows:
        if isinstance(day, str) and isinstance(image_id, str) and image_id:
            found[day] = image_id
    for source in (library.get("weekHold"), library.get("assigned")):
        if not isinstance(source, dict):
            continue
        for day, image_id in source.items():
            if isinstance(day, str) and isinstance(image_id, str) and start <= day <= today:
                found[day] = image_id
    return found


def store_plain_week(today: str) -> None:
    """Save this week's day pictures without an overlay. Drop them next Monday."""
    start = image_store._week_start(today)
    rewrite = STORE.meta_get("plain_week") != start
    for day, image_id in week_picture_ids(today).items():
        path = STORE.assembled_dir / f"{day}.jpg"
        if path.is_file() and not rewrite:
            continue
        body = plain_week_jpeg(image_id)
        if body is None:
            continue
        STORE.write_assembly(day, body, image_id)
    if rewrite:
        STORE.meta_set("plain_week", start)


def copy_shown_jpeg(today: str, image_id: str = "") -> bool:
    """Give this calendar day a JPEG of the frame that is still on the panel."""
    target = STORE.assembled_dir / f"{today}.jpg"
    if target.is_file():
        return False
    source = PREPARED if PREPARED.is_file() else None
    if source is None:
        older = [path for path in STORE.assembled_dir.glob("*.jpg") if path.stem < today and path.is_file()]
        source = max(older, key=lambda path: path.stem, default=None)
    if source is None:
        return False
    STORE.write_assembly(today, source.read_bytes(), image_id)
    print(f"Copied the current frame JPEG to {today}.jpg", flush=True)
    return True


def fill_week_jpegs(today: str, image_id: str = "") -> None:
    """Copy the previous frame JPEG onto days this week that never got their own."""
    day = datetime.strptime(today, "%Y-%m-%d").date()
    cursor = day - timedelta(days=day.weekday())
    last: Path | None = None
    while cursor <= day:
        iso = cursor.isoformat()
        path = STORE.assembled_dir / f"{iso}.jpg"
        if path.is_file():
            last = path
        elif last is not None:
            STORE.write_assembly(iso, last.read_bytes(), image_id)
            print(f"Copied the current frame JPEG to {iso}.jpg", flush=True)
            last = path
        cursor += timedelta(days=1)


def ensure_prepared(requested: str | None = None, force: bool = False) -> None:
    """Build a new packed frame only when today has a picture that is not already packed."""
    with LOCK:
        zone_name = active_zone_name(requested)
        today = zoned_today(zone_name)
        if STORE.plan_assignments(today):
            print(f"Filled the picture plan for {today}", flush=True)
        collapse_packed()
        signature = frame_signature(zone_name)
        stamp = load_json(STAMP)
        kept = packed_file()
        if signature is None or (not force and stamp.get("sig") == signature and kept.is_file()):
            image_id = str(stamp.get("image") or "")
            store_plain_week(today)
            fill_week_jpegs(today, image_id)
            copy_shown_jpeg(today, image_id)
            return
        body, packed, image_id = render_pair(zone_name)
        PREPARED.parent.mkdir(parents=True, exist_ok=True)
        temp = PREPARED.with_suffix(".jpg.tmp")
        temp.write_bytes(body)
        temp.replace(PREPARED)
        packed_temp = PREPARED_W6P.with_suffix(".w6p.tmp")
        packed_temp.write_bytes(packed)
        packed_temp.replace(PREPARED_W6P)
        current_temp = kept.with_suffix(".w6p.tmp")
        current_temp.write_bytes(packed)
        current_temp.replace(kept)
        for extra in STORE.assembled_dir.glob("*.w6p"):
            if extra.name != "today.w6p":
                extra.unlink()
        STORE.write_assembly(today, body, image_id)
        store_plain_week(today)
        fill_week_jpegs(today, image_id)
        save_json(STAMP, {"date": today, "zone": zone_name, "sig": signature, "image": image_id, "bytes": len(packed)})
        print(f"Prepared {today} in {zone_name} ({len(packed)} packed bytes)", flush=True)


def next_pull(now: datetime, update_time: str, interval_hours: int) -> datetime:
    hour, minute = (int(part) for part in update_time.split(":", 1))
    slot = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    step = timedelta(hours=interval_hours)
    while slot > now:
        slot -= step
    while slot <= now:
        slot += step
    return slot


def assembly_deadline(zone_name: str) -> datetime | None:
    current = STORE.latest_frame()
    if not isinstance(current, dict) or not clock_value(current.get("updateTime")):
        return None
    zone = zone_value(current.get("timezone")) or zone_name
    now = datetime.now(ZoneInfo(zone))
    pull = next_pull(now, pull_hour(current.get("updateTime")) or DAY_START, 24)
    return pull - timedelta(minutes=10)


def purge_assemblies(zone_name: str) -> None:
    today = datetime.strptime(zoned_today(zone_name), "%Y-%m-%d")
    monday = today - timedelta(days=today.weekday())
    STORE.purge_before(monday.date().isoformat())
    if STORE.assembled_dir.is_dir():
        for packed in STORE.assembled_dir.glob("*.w6p"):
            if packed.name != "today.w6p":
                packed.unlink()


def scheduler() -> None:
    while True:
        try:
            ensure_prepared()
            with LOCK:
                zone_name = active_zone_name()
            purge_assemblies(zone_name)
        except Exception as exc:
            print(f"Could not prepare today's frame: {exc}", flush=True)
            zone_name = "UTC"
        now = datetime.now(ZoneInfo(zone_name))
        midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=20, microsecond=0)
        deadline = assembly_deadline(zone_name)
        target = midnight
        if deadline is not None and deadline > now:
            target = min(midnight, deadline)
        WAKE.wait(timeout=max(1.0, (target - now).total_seconds()))
        WAKE.clear()


def clean(value: object, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    text = "".join(ch for ch in value.strip() if ch.isprintable())
    return text[:limit]


def load_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def clean_pill(data: dict) -> dict | None:
    cleaned: dict[str, int] = {}
    for key, (low, high) in PILL_LIMITS.items():
        value = data.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return None
        number = float(value)
        if number < low or number > high or number != int(number):
            return None
        cleaned[key] = int(number)
    return cleaned


def save_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(data, indent=2) + "\n")
    temp.replace(path)


def session_token(header: str | None) -> str:
    jar = SimpleCookie()
    try:
        jar.load(header or "")
    except Exception:
        return ""
    morsel = jar.get("wally_session")
    return morsel.value if morsel else ""


def session_ok(token: str) -> bool:
    if not token:
        return False
    now = datetime.now(timezone.utc)
    with LOCK:
        sessions = load_json(SESSIONS)
        expiry = sessions.get(token)
        if not isinstance(expiry, str):
            return False
        try:
            until = datetime.fromisoformat(expiry)
        except ValueError:
            return False
        if until.tzinfo is None:
            until = until.replace(tzinfo=timezone.utc)
        if until <= now:
            sessions.pop(token, None)
            save_json(SESSIONS, sessions)
            return False
        return True


def clock_value(value: object) -> str | None:
    if isinstance(value, str) and CLOCK.fullmatch(value):
        return value
    return None


def hour_clock(value: object) -> str | None:
    clock = clock_value(value)
    if clock is None:
        return None
    return f"{clock[:2]}:00"


DAY_START = "01:00"


def pull_hour(value: object) -> str | None:
    """A daily pull of 01:00 through 12:00. 12:00 is noon. Midnight and 13:00–23:00 are not valid."""
    clock = hour_clock(value)
    if clock is None:
        return None
    hour = int(clock[:2])
    if 1 <= hour <= 12:
        return clock
    return None


def firmware_version(value: object) -> str | None:
    """Accept a YYYY.W.R firmware version. Week is 1–53 and the release starts at 1."""
    if not isinstance(value, str) or not WEEKLY_VERSION.fullmatch(value):
        return None
    year, week, release = value.split(".")
    if len(year) != 4 or any(part != str(int(part)) for part in (year, week, release)):
        return None
    if not (1 <= int(week) <= 53 and int(release) >= 1):
        return None
    return value


def version_parts(value: object) -> tuple[int, int, int] | None:
    text = firmware_version(value)
    if text is None:
        return None
    year, week, release = text.split(".")
    return int(year), int(week), int(release)


def version_newer(left: object, right: object) -> bool:
    newer = version_parts(left)
    if newer is None:
        return False
    older = version_parts(right)
    if older is None:
        return True
    return newer > older


def ip_value(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > 64:
        return None
    try:
        ipaddress.ip_address(text)
    except ValueError:
        return None
    return text


def ha_key_value(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or not HA_KEY.fullmatch(text):
        return None
    return text


def state_value(value: object) -> str | None:
    if value == "Online":
        return "Online"
    if value in ("Offline", "Sleep"):
        return "Offline"
    return None


def kept_text(previous: dict, key: str) -> str | None:
    value = previous.get(key)
    return value if isinstance(value, str) and value else None


def apply_checkin(previous: dict, data: dict, now: str) -> tuple[dict, dict, bool]:
    """Store one frame report and build the response. The key stays out of the response."""
    sent_clock = hour_clock(data.get("updateTime"))
    sent_time = pull_hour(sent_clock)
    sent_zone = zone_value(data.get("timezone"))
    stored_time = pull_hour(previous.get("updateTime"))
    stored_zone = zone_value(previous.get("timezone"))
    pending = previous.get("schedulePending") is True and stored_time is not None
    zone_pending = previous.get("timezonePending") is True and stored_zone is not None
    update_time = sent_time if sent_time is not None else stored_time
    zone = sent_zone if sent_zone is not None else stored_zone
    override: dict = {}
    if sent_clock is not None and sent_time is None:
        update_time = stored_time or DAY_START
        pending = previous.get("schedulePending") is True and update_time != DAY_START
        if sent_clock != update_time:
            override["updateTime"] = update_time
            pending = True
    elif data.get("scheduleFromSetup") is True:
        pending = False
        if sent_time is not None:
            update_time = sent_time
        if sent_zone is not None:
            zone_pending = False
            zone = sent_zone
    else:
        if pending:
            kept = stored_time or DAY_START
            if sent_time == kept:
                pending = False
                update_time = kept
            else:
                update_time = kept
                override["updateTime"] = kept
        if zone_pending:
            if sent_zone == stored_zone:
                zone_pending = False
            else:
                zone = stored_zone
                override["timezone"] = stored_zone
    manual = previous.get("updateFirmware") is True
    if manual and version_newer(data.get("firmware"), previous.get("firmware")):
        manual = False
    auto = previous.get("autoUpdate")
    auto = True if auto is None else bool(auto)
    if "haKey" in data:
        ha_key = ha_key_value(data.get("haKey"))
        if ha_key is None and data.get("haKey") not in ("", None):
            ha_key = kept_text(previous, "haKey")
    else:
        ha_key = kept_text(previous, "haKey")
    if "ip" in data:
        ip = ip_value(data.get("ip"))
        if ip is None and data.get("ip") not in ("", None):
            ip = kept_text(previous, "ip")
    else:
        ip = kept_text(previous, "ip")
    if "state" in data:
        state = state_value(data.get("state")) or kept_text(previous, "state")
    else:
        state = kept_text(previous, "state")
    skipped = "battery" if data.get("updateSkipped") == "battery" else None
    if "trace" not in data:
        trace = None
    elif isinstance(data.get("trace"), dict):
        trace = data.get("trace")
    else:
        trace = previous.get("trace") if isinstance(previous.get("trace"), dict) else None
    report = {
        "name": data["name"],
        "id": data["id"],
        "battery": data["battery"],
        "firmware": data["firmware"],
        "lastPoll": now,
        "autoUpdate": auto,
        "updateFirmware": manual,
    }
    if update_time is not None:
        report["updateTime"] = update_time
    if zone is not None:
        report["timezone"] = zone
    if pending:
        report["schedulePending"] = True
    if zone_pending:
        report["timezonePending"] = True
    if state:
        report["state"] = state
    if ha_key:
        report["haKey"] = ha_key
    if ip:
        report["ip"] = ip
    if skipped:
        report["updateSkipped"] = skipped
    report["trace"] = trace
    payload = {"ok": True, "autoUpdate": auto, "updateFirmware": manual}
    payload.update(override)
    return report, payload, zone != stored_zone


def greatest_tag(releases: object) -> str | None:
    if not isinstance(releases, list):
        return None
    best: str | None = None
    best_parts: tuple[int, int, int, int] | None = None
    for item in releases:
        if not isinstance(item, dict) or item.get("draft") or item.get("prerelease"):
            continue
        tag = item.get("tag_name")
        parts = version_parts(tag)
        if parts is None:
            continue
        if best_parts is None or parts > best_parts:
            best = tag
            best_parts = parts
    return best


def next_releases_url(header: str | None) -> str | None:
    if not header:
        return None
    for part in header.split(","):
        if not re.search(r'rel="?next"?', part):
            continue
        match = re.search(r"<([^>]+)>", part)
        if match:
            return match.group(1)
    return None


def fetch_releases(url: str | None) -> tuple[bool, str | None]:
    pages: list = []
    for _ in range(10):
        if not url:
            break
        request = urllib.request.Request(
            url,
            headers={"User-Agent": "Wally", "Accept": "application/vnd.github+json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=8) as response:
                payload = json.loads(response.read().decode())
                url = next_releases_url(response.headers.get("Link"))
        except (OSError, urllib.error.URLError, json.JSONDecodeError, TimeoutError, ValueError):
            return False, None
        if not isinstance(payload, list):
            return False, None
        pages.extend(payload)
        if not url:
            break
    return True, greatest_tag(pages)


def cached_release(url: str, cache: dict, lock: threading.Lock) -> str | None:
    now = time.monotonic()
    with lock:
        age = now - float(cache["at"])
        if cache["ok"] and age < RELEASE_OK_TTL:
            tag = cache["tag"]
            return tag if isinstance(tag, str) else None
        if not cache["ok"] and cache["at"] and age < RELEASE_FAIL_TTL:
            return None
    ok, tag = fetch_releases(url)
    with lock:
        cache["at"] = time.monotonic()
        cache["ok"] = ok
        cache["tag"] = tag
    return tag if ok else None


def portal_version() -> str:
    try:
        data = json.loads((ROOT / "versions" / "releases.json").read_text())
    except (OSError, json.JSONDecodeError):
        return ""
    text = data.get("web") if isinstance(data, dict) else ""
    return firmware_version(text) or ""


def portal_release_notice() -> dict:
    current = portal_version()
    newest = cached_release(PORTAL_RELEASES_URL, _portal_release_cache, _portal_release_lock)
    available = newest if newest and version_newer(newest, current) else ""
    return {"ok": True, "version": current, "available": available}


OTA_DIR = DATA / "firmware"
MD5_HEX = re.compile(r"^[0-9a-f]{32}$")
_ota_lock = threading.Lock()
_ota_inflight: set[str] = set()


def ota_paths(tag: str) -> tuple[Path, Path]:
    folder = OTA_DIR / tag
    return folder / "wally.ota.bin", folder / "wally.ota.md5"


def md5_text(path: Path) -> str | None:
    try:
        raw = path.read_text(errors="replace").strip().lower()
    except OSError:
        return None
    token = raw.split()[0] if raw else ""
    if MD5_HEX.fullmatch(token):
        return token
    return None


def ota_ready(tag: str) -> bool:
    if firmware_version(tag) != tag:
        return False
    binary, digest = ota_paths(tag)
    return binary.is_file() and binary.stat().st_size > 0 and md5_text(digest) is not None


def _fetch_file(url: str, dest: Path) -> None:
    partial = dest.with_name(dest.name + ".part")
    request = urllib.request.Request(url, headers={"User-Agent": "Wally"})
    with urllib.request.urlopen(request, timeout=180) as response, partial.open("wb") as handle:
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            handle.write(chunk)
    partial.replace(dest)


def _download_ota(tag: str) -> None:
    try:
        binary, digest = ota_paths(tag)
        binary.parent.mkdir(parents=True, exist_ok=True)
        base = f"https://github.com/pixelwave/wally-firmware/releases/download/{tag}/"
        if not binary.is_file() or binary.stat().st_size == 0:
            _fetch_file(base + "wally.ota.bin", binary)
        if md5_text(digest) is None:
            _fetch_file(base + "wally.ota.md5", digest)
    except (OSError, urllib.error.URLError, TimeoutError, ValueError):
        print(f"OTA cache missed {tag}")
    finally:
        with _ota_lock:
            _ota_inflight.discard(tag)


def ensure_ota(tag: str) -> None:
    """Cache the release in the background. The check-in does not wait."""
    if firmware_version(tag) != tag or ota_ready(tag):
        return
    with _ota_lock:
        if tag in _ota_inflight:
            return
        _ota_inflight.add(tag)
    threading.Thread(target=_download_ota, args=(tag,), daemon=True).start()


def cached_firmware() -> str | None:
    tag = newest_release()
    if tag and ota_ready(tag):
        return tag
    if tag:
        ensure_ota(tag)
    return None


def newest_release() -> str | None:
    return cached_release(RELEASES_URL, _release_cache, _release_lock)


def hours_value(value: object) -> int | None:
    if isinstance(value, str) and value.isdigit():
        value = int(value)
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    if 1 <= value <= 24:
        return value
    return None


def latest_device() -> dict | None:
    return STORE.latest_frame()


def public_device(report: dict) -> dict:
    return {key: report[key] for key in PUBLIC_KEYS if key in report}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        print(f"{self.address_string()} {fmt % args}")

    def do_HEAD(self) -> None:
        path = self.path.split("?", 1)[0]
        if self._stored_file(path, write_body=False):
            return
        if path in ("/wally", "/api/device/image"):
            self._serve(write_body=False)
            return
        if PORTAL and self._portal_file(path, write_body=False):
            return
        self.send_error(404)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if self._stored_file(path, write_body=True):
            return
        if path == "/api/device/ota.bin":
            self._ota_bin()
            return
        if path == "/api/device/ota.md5":
            self._ota_md5()
            return
        if path == "/api/device":
            self._device()
            return
        if path == "/api/assemble":
            self._assemble_status()
            return
        if path == "/api/calendar":
            self._calendar()
            return
        if path == "/api/weather":
            self._weather()
            return
        if path == "/api/portal":
            self._portal()
            return
        if path == "/api/portal-release":
            self._portal_release()
            return
        if path == "/api/overlay-templates":
            self._overlay_templates()
            return
        if path == "/api/database":
            self._database()
            return
        if path == "/api/health":
            stamp = load_json(STAMP) if SCHEDULE else {}
            self._json(200, {"ok": True, "prepared": stamp.get("date", ""), "timezone": stamp.get("zone", "")})
            return
        if path in ("/wally", "/api/device/image"):
            self._serve(write_body=True)
            return
        if PORTAL and self._portal_file(path, write_body=True):
            return
        self.send_error(404)

    def do_PUT(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/library.json":
            self._put_library()
            return
        if path == "/frame.json":
            self._put_json_file(FRAME_LOOK, 64_000)
            return
        if path == "/pill.json":
            self._put_pill()
            return
        image_id = image_id_of(path)
        if image_id and path == f"/api/images/{image_id}":
            self._put_original(image_id)
            return
        if not PORTAL:
            self.send_error(404)
            return
        name = upload_name(path)
        if name:
            self._put_upload(name)
            return
        self.send_error(404)

    def do_DELETE(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/api/device":
            self._forget_device()
            return
        image_id = image_id_of(path)
        if image_id and path == f"/api/images/{image_id}":
            with LOCK:
                STORE.delete_picture(image_id)
            self._empty(204)
            return
        if not PORTAL:
            self.send_error(404)
            return
        name = upload_name(path)
        if not name:
            self.send_error(404)
            return
        target = UPLOADS / name
        if target.is_file():
            target.unlink()
        WAKE.set()
        self._empty(204)

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/api/login":
            self._login()
            return
        if path == "/api/password":
            self._password()
            return
        if path == "/api/device/report":
            self._report()
            return
        if path == "/api/device/schedule":
            self._schedule()
            return
        if path == "/api/device/firmware":
            self._firmware()
            return
        if path == "/api/device/debug":
            self._debug()
            return
        if path == "/api/assemble":
            self._assemble_now()
            return
        if path == "/library.json":
            self._picture_plan()
            return
        if path == "/api/calendar":
            self._calendar()
            return
        if path == "/api/weather":
            self._weather()
            return
        if path == "/api/portal":
            self._portal()
            return
        if path == "/api/overlay-templates":
            self._overlay_templates()
            return
        if path == "/api/database":
            self._database_write()
            return
        image_id = image_id_of(path)
        if image_id and path == f"/api/images/{image_id}/thumb":
            self._rebuild_thumb(image_id)
            return
        self.send_error(404)

    def _read_json(self, limit: int = 4096) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > limit:
            return None
        try:
            data = json.loads(self.rfile.read(length).decode())
        except (UnicodeError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def _json(self, status: int, payload: dict, cookie: str = "") -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _login(self) -> None:
        ip = self.client_address[0] if self.client_address else ""
        if login_blocked(ip):
            self._json(429, {"ok": False})
            return
        data = self._read_json()
        password = data.get("password") if data else None
        if not isinstance(password, str) or len(password) > 128 or not hmac.compare_digest(password, portal_password()):
            login_failed(ip)
            self._json(401, {"ok": False})
            return
        login_succeeded(ip)
        token = secrets.token_urlsafe(32)
        until = datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)
        with LOCK:
            sessions = load_json(SESSIONS)
            sessions[token] = until.isoformat()
            if len(sessions) > 40:
                sessions = dict(list(sessions.items())[-40:])
            save_json(SESSIONS, sessions)
        secure = self.headers.get("X-Forwarded-Proto", "") == "https"
        cookie = f"wally_session={token}; HttpOnly; Path=/; SameSite=Lax; Max-Age={SESSION_HOURS * 3600}"
        if secure:
            cookie += "; Secure"
        self._json(200, {"ok": True}, cookie)

    def _password(self) -> None:
        token = session_token(self.headers.get("Cookie"))
        if not session_ok(token):
            self._json(401, {"ok": False})
            return
        data = self._read_json() or {}
        current = data.get("current")
        nxt = data.get("next")
        if not isinstance(current, str) or not isinstance(nxt, str):
            self._json(400, {"ok": False})
            return
        nxt = nxt.strip()
        if not hmac.compare_digest(current, portal_password()):
            self._json(403, {"ok": False, "error": "current"})
            return
        if not nxt or len(nxt) > 128 or any(not ch.isprintable() for ch in nxt):
            self._json(400, {"ok": False, "error": "next"})
            return
        with LOCK:
            save_password(nxt)
            sessions = load_json(SESSIONS)
            kept = sessions.get(token)
            sessions.clear()
            if isinstance(kept, str):
                sessions[token] = kept
            save_json(SESSIONS, sessions)
        self._json(200, {"ok": True})

    def _device(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        report = latest_device()
        body = public_device(report) if report else {}
        body["debug"] = STORE.debug_enabled()
        if isinstance(report, dict) and isinstance(report.get("id"), str):
            body["events"] = STORE.frame_events(report["id"])
        packed = packed_file()
        if packed.is_file():
            body["packedAt"] = datetime.fromtimestamp(packed.stat().st_mtime, timezone.utc).isoformat()
        if report:
            tag = cached_firmware()
            if tag:
                body["availableFirmware"] = tag
        self._json(200, body)

    def _report(self) -> None:
        if not authorized(self.headers.get("Authorization")):
            self._json(401, {"ok": False})
            return
        data = self._read_json(8192)
        if data is None:
            self._json(400, {"ok": False})
            return
        name = clean(data.get("name"), 64) or "Wally"
        frame_id = clean(data.get("id"), 32)
        firmware = firmware_version(clean(data.get("firmware"), 32))
        battery = data.get("battery")
        if isinstance(battery, str) and battery.isdigit():
            battery = int(battery)
        if not FRAME_ID.fullmatch(frame_id) or firmware is None or not isinstance(battery, int):
            self._json(400, {"ok": False})
            return
        battery = max(0, min(100, battery))
        incoming = {
            "name": name,
            "id": frame_id,
            "battery": battery,
            "firmware": firmware,
            "updateTime": data.get("updateTime"),
            "timezone": data.get("timezone"),
            "scheduleFromSetup": data.get("scheduleFromSetup") is True,
            "updateSkipped": data.get("updateSkipped"),
        }
        if "state" in data:
            incoming["state"] = data.get("state")
        if "haKey" in data:
            incoming["haKey"] = data.get("haKey")
        if "ip" in data:
            incoming["ip"] = data.get("ip")
        if "trace" in data:
            incoming["trace"] = data.get("trace")
        now = datetime.now(timezone.utc).isoformat()
        with LOCK:
            debug = STORE.debug_enabled()
            previous = STORE.get_frame(frame_id) or {}
            if not debug and isinstance(incoming.get("trace"), dict):
                incoming["trace"] = previous.get("trace") if isinstance(previous.get("trace"), dict) else None
            report, payload, zone_changed = apply_checkin(previous, incoming, now)
            if debug and isinstance(data.get("trace"), dict):
                STORE.add_frame_event(frame_id, now, data["trace"])
            STORE.upsert_frame(report)
        payload["debug"] = debug
        tag = cached_firmware()
        if tag:
            payload["availableFirmware"] = tag
        if zone_changed:
            WAKE.set()
        payload["time"] = int(time.time())
        self._json(200, payload)

    def _send_path(self, path: Path, content_type: str) -> None:
        size = path.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with path.open("rb") as handle:
            while True:
                chunk = handle.read(64 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def _ota_bin(self) -> None:
        tag = cached_firmware()
        if tag is None:
            self.send_error(404)
            return
        self._send_path(ota_paths(tag)[0], "application/octet-stream")

    def _ota_md5(self) -> None:
        tag = cached_firmware()
        text = md5_text(ota_paths(tag)[1]) if tag else None
        if text is None:
            self.send_error(404)
            return
        body = text.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _schedule(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        data = self._read_json() or {}
        requested = hour_clock(data.get("updateTime"))
        update = pull_hour(requested)
        if requested is None:
            self._json(400, {"ok": False})
            return
        zone = None
        if "timezone" in data:
            zone = zone_value(data.get("timezone"))
            if zone is None:
                self._json(400, {"ok": False})
                return
        with LOCK:
            record = STORE.latest_frame()
            if not isinstance(record, dict) or not isinstance(record.get("id"), str):
                self._json(409, {"ok": False})
                return
            if update is None:
                kept = pull_hour(record.get("updateTime")) or DAY_START
                if record.get("updateTime") != kept:
                    record["updateTime"] = kept
                    record["schedulePending"] = True
                    STORE.upsert_frame(record)
                self._json(400, {"ok": False})
                return
            record["updateTime"] = update
            record["schedulePending"] = True
            if zone is not None and zone != record.get("timezone"):
                record["timezone"] = zone
                record["timezonePending"] = True
            STORE.upsert_frame(record)
        WAKE.set()
        self._json(200, {"ok": True})

    def _firmware(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        data = self._read_json() or {}
        if "autoUpdate" not in data and "updateFirmware" not in data:
            self._json(400, {"ok": False})
            return
        auto = data.get("autoUpdate") if "autoUpdate" in data else None
        manual = data.get("updateFirmware") if "updateFirmware" in data else None
        if (auto is not None and not isinstance(auto, bool)) or (manual is not None and not isinstance(manual, bool)):
            self._json(400, {"ok": False})
            return
        with LOCK:
            record = STORE.latest_frame()
            if not isinstance(record, dict) or not isinstance(record.get("id"), str):
                self._json(409, {"ok": False})
                return
            if auto is not None:
                record["autoUpdate"] = auto
            if manual is not None:
                record["updateFirmware"] = manual
            STORE.upsert_frame(record)
        self._json(200, {"ok": True})

    def _debug(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        data = self._read_json() or {}
        enabled = data.get("debug")
        if not isinstance(enabled, bool):
            self._json(400, {"ok": False})
            return
        with LOCK:
            STORE.set_debug(enabled)
        self._json(200, {"ok": True, "debug": enabled})

    def _forget_device(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        with LOCK:
            record = STORE.latest_frame()
            frame_id = record.get("id") if isinstance(record, dict) else None
            if isinstance(frame_id, str) and frame_id:
                STORE.delete_frame(frame_id)
                devices = load_json(DEVICES)
                if frame_id in devices:
                    devices.pop(frame_id, None)
                    save_json(DEVICES, devices)
        WAKE.set()
        self._json(200, {"ok": True})

    def _assemble_status(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        with LOCK:
            day = zoned_today(active_zone_name())
            exists = packed_file().is_file() or PREPARED_W6P.is_file()
        self._json(200, {"date": day, "exists": exists})

    def _assemble_now(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        try:
            ensure_prepared(force=True)
        except Exception as exc:
            print(f"Could not assemble today's frame: {exc}", flush=True)
            self._json(500, {"ok": False})
            return
        with LOCK:
            day = zoned_today(active_zone_name())
        self._json(200, {"ok": True, "date": day})

    def _serve(self, write_body: bool) -> None:
        path = self.path.split("?", 1)[0]
        if path not in ("/wally", "/api/device/image"):
            self.send_error(404)
            return
        if not authorized(self.headers.get("Authorization")):
            body = b"Unauthorized\n"
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="Wally"')
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if write_body:
                self.wfile.write(body)
            return
        requested = self._requested_zone()
        try:
            ensure_prepared(requested)
        except Exception as exc:
            print(f"Could not prepare today's frame: {exc}", flush=True)
            self.send_error(500)
            return
        current = packed_file()
        if not current.is_file():
            self.send_error(404)
            return
        body = current.read_bytes()
        etag = hashlib.sha256(body).hexdigest()
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Wally-Packing", "w6p")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("ETag", f'"{etag}"')
        self.send_header("Wally-Width", str(WIDTH))
        self.send_header("Wally-Height", str(HEIGHT))
        self.end_headers()
        if write_body:
            self.wfile.write(body)

    def _requested_zone(self) -> str | None:
        header = (self.headers.get("X-Wally-Timezone") or "").strip()
        if header:
            return unquote(header)
        query = self.path.split("?", 1)[1] if "?" in self.path else ""
        values = parse_qs(query, keep_blank_values=False).get("timezone") or []
        return values[0] if values else None

    def _empty(self, status: int) -> None:
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _read_limited(self, limit: int) -> bytes | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length < 0 or length > limit:
            return None
        return self.rfile.read(length)

    def _calendar_body(self) -> dict:
        url = (STORE.meta_get("calendar_url") or "").strip()
        if not url:
            return {"ok": True, "configured": False, "events": [], "url": ""}
        with LOCK:
            zone = active_zone_name()
        today = datetime.now(ZoneInfo(zone)).date()
        try:
            rows = calendar_ics.events_between(url, today - timedelta(days=7), today + timedelta(days=90), zone)
        except ValueError as exc:
            return {"ok": False, "configured": True, "error": str(exc), "events": [], "url": url}
        return {"ok": True, "configured": True, "events": rows, "url": url}

    def _calendar(self) -> None:
        if self.command == "POST":
            payload = self._read_json(4_000)
            if not isinstance(payload, dict) or not isinstance(payload.get("url"), str):
                self._json(400, {"ok": False, "error": "Missing calendar link"})
                return
            url = payload["url"].strip()
            if url:
                try:
                    with LOCK:
                        zone = active_zone_name()
                    today = datetime.now(ZoneInfo(zone)).date()
                    calendar_ics.events_between(url, today, today, zone)
                except ValueError as exc:
                    self._json(400, {"ok": False, "error": str(exc)})
                    return
            else:
                calendar_ics._CACHE.clear()
            STORE.meta_set("calendar_url", url)
        self._json(200, self._calendar_body())

    def _weather_body(self) -> dict:
        saved = (STORE.meta_get("weather_url") or "").strip()
        return {"ok": True, "url": saved or OPEN_METEO_FORECAST, "stored": bool(saved)}

    def _portal_release(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        self._json(200, portal_release_notice())

    def _weather(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        if self.command == "POST":
            payload = self._read_json(4_000)
            if not isinstance(payload, dict) or not isinstance(payload.get("url"), str):
                self._json(400, {"ok": False, "error": "Missing weather address"})
                return
            try:
                url = open_meteo_forecast(payload["url"])
            except ValueError as exc:
                self._json(400, {"ok": False, "error": str(exc)})
                return
            STORE.meta_set("weather_url", url)
        self._json(200, self._weather_body())

    def _portal_body(self) -> dict:
        raw = STORE.meta_get("portal")
        if not raw:
            return {"ok": True, "stored": False, "portal": portal_record({})}
        try:
            saved = json.loads(raw)
        except json.JSONDecodeError:
            saved = {}
        return {"ok": True, "stored": True, "portal": portal_record(saved)}

    def _portal(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        if self.command == "POST":
            payload = self._read_json(16_000)
            if not isinstance(payload, dict):
                self._json(400, {"ok": False, "error": "Missing portal settings"})
                return
            previous = default_look()
            STORE.meta_set("portal", json.dumps(portal_record(payload), separators=(",", ":")))
            if default_look() != previous:
                WAKE.set()
        self._json(200, self._portal_body())

    def _templates_body(self) -> dict:
        raw = STORE.meta_get("overlay_templates")
        if not raw:
            return {"ok": True, "stored": False, "templates": []}
        try:
            saved = json.loads(raw)
        except json.JSONDecodeError:
            saved = None
        slots = template_slots(saved)
        if slots is None:
            return {"ok": True, "stored": False, "templates": []}
        return {"ok": True, "stored": True, "templates": slots}

    def _overlay_templates(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        if self.command == "POST":
            payload = self._read_json(1_200_000)
            slots = template_slots(payload.get("templates") if isinstance(payload, dict) else None)
            if slots is None:
                self._json(400, {"ok": False, "error": "The template list is not valid"})
                return
            STORE.meta_set("overlay_templates", json.dumps(slots, separators=(",", ":")))
        self._json(200, self._templates_body())

    def _picture_plan(self) -> None:
        payload = self._read_json(4_000)
        if not isinstance(payload, dict):
            self._json(400, {"ok": False})
            return
        with LOCK:
            saved = STORE.set_picture_plan(
                payload.get("randomIfEmpty") is True,
                payload.get("autoPopulate") is True,
                zoned_today(active_zone_name()),
            )
        WAKE.set()
        self._json(200, saved)

    def _put_library(self) -> None:
        raw = self._read_limited(1_000_000)
        if raw is None:
            self._json(400, {"ok": False})
            return
        try:
            data = json.loads(raw.decode())
        except (UnicodeError, json.JSONDecodeError):
            self._json(400, {"ok": False})
            return
        if not isinstance(data, dict):
            self._json(400, {"ok": False})
            return
        with LOCK:
            previous = STORE.export_library()
            old = previous.get("pictures") if isinstance(previous.get("pictures"), list) else []
            new = data.get("pictures") if isinstance(data.get("pictures"), list) else []
            STORE.sync_thumbs(old, new, WEEK)
            data["pictures"] = new
            STORE.import_library(data)
            ids = {item.get("id") for item in new if isinstance(item, dict) and isinstance(item.get("id"), str)}
            STORE.reconcile(ids)
            STORE.plan_assignments(zoned_today(active_zone_name()))
            saved = STORE.export_library()
        WAKE.set()
        self._json(200, saved)

    def _put_original(self, image_id: str) -> None:
        body = self._read_limited(25_000_000)
        if not body:
            self._json(400, {"ok": False})
            return
        try:
            stored = STORE.store_original(image_id, body, self.headers.get("Content-Type") or "")
        except (ValueError, OSError):
            self._json(400, {"ok": False})
            return
        self._json(200, stored)

    def _rebuild_thumb(self, image_id: str) -> None:
        raw = self._read_limited(100_000) or b"{}"
        try:
            data = json.loads(raw.decode())
        except (UnicodeError, json.JSONDecodeError):
            data = {}
        style = data.get("style") if isinstance(data, dict) and isinstance(data.get("style"), dict) else None
        with LOCK:
            STORE.rebuild_thumb(image_id, style)
        self._empty(204)

    def _send_json_file(self, path: Path, factory: dict, write_body: bool) -> None:
        loaded = load_json(path)
        stored = path.is_file() and bool(loaded)
        data = loaded if stored else factory
        body = (json.dumps(data, indent=2) + "\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Wally-Stored", "1" if stored else "0")
        self.end_headers()
        if write_body:
            self.wfile.write(body)

    def _put_pill(self) -> None:
        raw = self._read_limited(8_000)
        if raw is None:
            self._json(400, {"ok": False})
            return
        try:
            data = json.loads(raw.decode())
        except (UnicodeError, json.JSONDecodeError):
            self._json(400, {"ok": False})
            return
        cleaned = clean_pill(data) if isinstance(data, dict) else None
        if cleaned is None:
            self._json(400, {"ok": False})
            return
        save_json(PILL_LOOK, cleaned)
        self._empty(204)

    def _put_json_file(self, path: Path, limit: int) -> None:
        raw = self._read_limited(limit)
        if raw is None:
            self._json(400, {"ok": False})
            return
        try:
            data = json.loads(raw.decode())
        except (UnicodeError, json.JSONDecodeError):
            self._json(400, {"ok": False})
            return
        if not isinstance(data, dict):
            self._json(400, {"ok": False})
            return
        save_json(path, data)
        self._empty(204)

    def _send_library(self, write_body: bool) -> None:
        body = (json.dumps(STORE.export_library(), indent=2) + "\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if write_body:
            self.wfile.write(body)

    def _database(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        self._json(200, STORE.snapshot())

    def _database_write(self) -> None:
        if not session_ok(session_token(self.headers.get("Cookie"))):
            self._json(401, {"ok": False})
            return
        payload = self._read_json(500_000)
        if payload is None:
            self._json(400, {"ok": False, "error": "Could not read that edit"})
            return
        try:
            doomed = STORE.edit_table(payload)
        except ValueError as exc:
            self._json(400, {"ok": False, "error": str(exc)})
            return
        for path in doomed:
            if path.is_file():
                path.unlink()
        WAKE.set()
        self._json(200, STORE.snapshot())

    def _stored_file(self, path: str, write_body: bool) -> bool:
        if path == "/library.json":
            self._send_library(write_body)
            return True
        if path == "/frame.json":
            self._send_json_file(FRAME_LOOK, FRAME_FACTORY, write_body)
            return True
        if path == "/pill.json":
            self._send_json_file(PILL_LOOK, PILL_FACTORY, write_body)
            return True
        if path.startswith("/previews/"):
            self._preview(path, write_body)
            return True
        target = STORE.file_for_url(path)
        if target is None:
            return False
        if not target.is_file():
            self.send_error(404)
            return True
        self._send_file(target, write_body, "no-cache")
        return True

    def _preview(self, path: str, write_body: bool) -> None:
        name = path.removeprefix("/previews/")
        image_id = name[:-4] if name.endswith(".jpg") else ""
        if not IMAGE_ID.fullmatch(image_id):
            self.send_error(404)
            return
        target = STORE.ensure_preview(image_id, WEEK)
        if target is None or not target.is_file():
            self.send_error(404)
            return
        self._send_file(target, write_body, "no-cache")

    def _put_upload(self, name: str) -> None:
        raw = self._read_limited(8_000_000)
        if not raw or raw[0:2] != b"\xff\xd8":
            self._json(400, {"ok": False})
            return
        UPLOADS.mkdir(parents=True, exist_ok=True)
        target = UPLOADS / name
        temp = target.with_suffix(".jpg.tmp")
        temp.write_bytes(raw)
        temp.replace(target)
        WAKE.set()
        self._empty(204)

    def _send_file(self, target: Path, write_body: bool, cache: str) -> None:
        body = target.read_bytes()
        mime = MIME.get(target.suffix.lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        if write_body:
            self.wfile.write(body)

    def _portal_file(self, path: str, write_body: bool) -> bool:
        if path == "/library.json":
            self._send_library(write_body)
            return True
        if path == "/frame.json":
            self._send_json_file(FRAME_LOOK, FRAME_FACTORY, write_body)
            return True
        if path == "/pill.json":
            self._send_json_file(PILL_LOOK, PILL_FACTORY, write_body)
            return True
        name = upload_name(path)
        if name:
            target = UPLOADS / name
            if not target.is_file():
                self.send_error(404)
                return True
            self._send_file(target, write_body, "no-cache")
            return True
        if not WEB:
            return False
        if path == "/":
            target = WEB / "index.html"
        else:
            relative = path.lstrip("/")
            if not relative or ".." in Path(relative).parts:
                self.send_error(404)
                return True
            target = WEB / relative
            if not inside(WEB, target):
                self.send_error(404)
                return True
            if target.is_dir():
                target = target / "index.html"
        if not target.is_file():
            self.send_error(404)
            return True
        cache = "no-cache" if target.suffix.lower() == ".html" else "public, max-age=86400"
        self._send_file(target, write_body, cache)
        return True


MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".json": "application/json; charset=utf-8",
    ".w6p": "application/octet-stream",
    ".ico": "image/x-icon",
}


def image_id_of(path: str) -> str:
    if not path.startswith("/api/images/"):
        return ""
    image_id = path.removeprefix("/api/images/").split("/", 1)[0]
    return image_id if IMAGE_ID.fullmatch(image_id) else ""


def upload_name(path: str) -> str:
    if not path.startswith("/uploads/"):
        return ""
    name = path.removeprefix("/uploads/")
    if "/" in name or not UPLOAD_NAME.fullmatch(name):
        return ""
    return name


def inside(root: Path, candidate: Path) -> bool:
    try:
        candidate.resolve().relative_to(root.resolve())
    except ValueError:
        return False
    return True


if __name__ == "__main__":
    STORE.migrate_json_once(LIBRARY, WEEK)
    seed_defaults()
    STORE.import_devices(load_json(DEVICES))
    if SCHEDULE:
        threading.Thread(target=scheduler, name="wally-day", daemon=True).start()
    print(f"Wally listening on {HOST}:{PORT}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
