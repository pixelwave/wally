"""Raw uploads, cover thumbnails, and the day's assembled frame.

The catalog is SQLite. The pixels stay files under the data directory.
Deleting a picture removes its raw file and its thumbnail. Assembled days
stay until the Monday after their week.
"""

from __future__ import annotations

import json
import random
import re
import shutil
import sqlite3
import threading
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageOps

PANEL_W = 1200
PANEL_H = 1600
THUMB_W = 300
THUMB_H = 400
COLORS = {
    "black": (0, 0, 0),
    "white": (255, 255, 255),
    "yellow": (255, 255, 0),
    "red": (255, 0, 0),
    "blue": (0, 0, 255),
    "green": (0, 255, 0),
}
TYPES = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")


def _shift_day(iso: str, days: int) -> str:
    return (datetime.strptime(iso, "%Y-%m-%d").date() + timedelta(days=days)).isoformat()


def _week_start(iso: str) -> str:
    day = datetime.strptime(iso, "%Y-%m-%d").date()
    return (day - timedelta(days=day.weekday())).isoformat()


def plan_days(
    library: dict,
    today: str,
    *,
    random_if_empty: bool,
    auto_populate: bool,
    rng: random.Random | None = None,
) -> dict:
    """Settle past days, then fill open days when a picture plan is on.

    Auto populate places every unassigned picture on the next open day,
    new pictures before used ones. Random if empty fills today only, and
    skips yesterday's picture when another choice exists.
    """
    pictures = library.get("pictures") if isinstance(library.get("pictures"), list) else []
    ids = [item.get("id") for item in pictures if isinstance(item, dict) and isinstance(item.get("id"), str)]
    known = set(ids)
    order = [item for item in (library.get("order") or []) if isinstance(item, str) and item in known]
    for image_id in ids:
        if image_id not in order:
            order.append(image_id)
    trashed = {item for item in (library.get("trashed") or []) if isinstance(item, str)}
    used = {item for item in (library.get("usedIds") or []) if isinstance(item, str) and item in known}
    incoming = library.get("assigned") if isinstance(library.get("assigned"), dict) else {}
    week_hold = library.get("weekHold") if isinstance(library.get("weekHold"), dict) else {}
    start = _week_start(today)
    yesterday = _shift_day(today, -1)
    avoid = incoming.get(yesterday) if isinstance(incoming.get(yesterday), str) else ""
    assigned: dict[str, str] = {}
    held: dict[str, str] = {}
    taken: set[str] = set()
    for day, image_id in week_hold.items():
        if isinstance(day, str) and isinstance(image_id, str) and start <= day < today and image_id in known and image_id not in trashed:
            held[day] = image_id
    for day in sorted(day for day in incoming if isinstance(day, str) and DAY.fullmatch(day)):
        image_id = incoming.get(day)
        if not isinstance(image_id, str) or image_id not in known or image_id in trashed or image_id in taken:
            continue
        if day < today:
            used.add(image_id)
            if day >= start:
                held[day] = image_id
                if day == yesterday:
                    avoid = image_id
            continue
        taken.add(image_id)
        assigned[day] = image_id
    if not random_if_empty and not auto_populate:
        return {"assigned": assigned, "usedIds": [image_id for image_id in order if image_id in used], "weekHold": held}

    def open_day() -> str:
        day = today
        while day in assigned:
            day = _shift_day(day, 1)
        return day

    if auto_populate:
        fresh = [image_id for image_id in order if image_id not in trashed and image_id not in taken and image_id not in used]
        played = [image_id for image_id in order if image_id not in trashed and image_id not in taken and image_id in used]
        for image_id in fresh + played:
            day = open_day()
            assigned[day] = image_id
            taken.add(image_id)
    if random_if_empty and today not in assigned:
        pool = [image_id for image_id in order if image_id not in trashed and image_id not in taken]
        choices = [image_id for image_id in pool if image_id != avoid] or pool
        if choices:
            pick = (rng or random.Random()).choice(choices)
            assigned[today] = pick
            taken.add(pick)
    return {"assigned": assigned, "usedIds": [image_id for image_id in order if image_id in used], "weekHold": held}
TABLES = {
    "pictures": {
        "pk": ("id",),
        "columns": ("id", "name", "src", "raw", "style_json", "sort_order", "trashed", "used"),
        "ints": frozenset({"sort_order", "trashed", "used"}),
        "flags": frozenset({"trashed", "used"}),
        "optional": frozenset({"raw", "style_json"}),
        "order": "sort_order, id",
    },
    "assignments": {
        "pk": ("day",),
        "columns": ("day", "picture_id"),
        "ints": frozenset(),
        "flags": frozenset(),
        "optional": frozenset(),
        "order": "day",
    },
    "files": {
        "pk": ("id",),
        "columns": ("id", "raw_path", "thumb_path", "created_at"),
        "ints": frozenset(),
        "flags": frozenset(),
        "optional": frozenset(),
        "order": "id",
    },
    "assemblies": {
        "pk": ("day",),
        "columns": ("day", "path", "picture_id", "built_at"),
        "ints": frozenset(),
        "flags": frozenset(),
        "optional": frozenset({"picture_id"}),
        "order": "day",
    },
    "overlay_overrides": {
        "pk": ("picture_id",),
        "columns": ("picture_id", "forced_on"),
        "ints": frozenset({"forced_on"}),
        "flags": frozenset({"forced_on"}),
        "optional": frozenset(),
        "order": "picture_id",
    },
    "week_hold": {
        "pk": ("day",),
        "columns": ("day", "picture_id"),
        "ints": frozenset(),
        "flags": frozenset(),
        "optional": frozenset(),
        "order": "day",
    },
    "meta": {
        "pk": ("key",),
        "columns": ("key", "value"),
        "ints": frozenset(),
        "flags": frozenset(),
        "optional": frozenset(),
        "order": "key",
    },
    "frames": {
        "pk": ("id",),
        "columns": (
            "id", "name", "battery", "firmware", "timezone", "update_time", "last_poll",
            "schedule_pending", "timezone_pending", "auto_update", "firmware_update",
            "state", "ha_key", "ip", "update_skipped", "trace",
        ),
        "ints": frozenset({"battery", "schedule_pending", "timezone_pending", "auto_update", "firmware_update"}),
        "flags": frozenset({"schedule_pending", "timezone_pending", "auto_update", "firmware_update"}),
        "optional": frozenset({"timezone", "update_time", "state", "ha_key", "ip", "update_skipped", "trace"}),
        "order": "last_poll",
    },
    "frame_events": {
        "pk": ("id",),
        "columns": ("id", "frame_id", "at", "body"),
        "ints": frozenset({"id"}),
        "flags": frozenset(),
        "optional": frozenset({"frame_id", "at", "body"}),
        "order": "id DESC",
    },
}
TABLE_ORDER = tuple(TABLES)


def open_store(data: Path):
    data.mkdir(parents=True, exist_ok=True)
    for name in ("raw", "thumbs", "previews", "assembled", "uploads"):
        (data / name).mkdir(parents=True, exist_ok=True)
    db = data / "catalog.sqlite"
    conn = sqlite3.connect(db, check_same_thread=False)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS files (
            id TEXT PRIMARY KEY,
            raw_path TEXT NOT NULL,
            thumb_path TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS assemblies (
            day TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            picture_id TEXT,
            built_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS pictures (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            src TEXT NOT NULL,
            raw TEXT,
            style_json TEXT,
            sort_order INTEGER NOT NULL,
            trashed INTEGER NOT NULL DEFAULT 0,
            used INTEGER NOT NULL DEFAULT 0
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS assignments (
            day TEXT PRIMARY KEY,
            picture_id TEXT NOT NULL
        )
        """
    )
    conn.execute("DROP TABLE IF EXISTS locks")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS overlay_overrides (
            picture_id TEXT PRIMARY KEY,
            forced_on INTEGER NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS week_hold (
            day TEXT PRIMARY KEY,
            picture_id TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS frames (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            battery INTEGER NOT NULL,
            firmware TEXT NOT NULL,
            timezone TEXT,
            update_time TEXT,
            last_poll TEXT NOT NULL,
            schedule_pending INTEGER NOT NULL DEFAULT 0,
            timezone_pending INTEGER NOT NULL DEFAULT 0,
            auto_update INTEGER NOT NULL DEFAULT 1,
            firmware_update INTEGER NOT NULL DEFAULT 0,
            state TEXT,
            ha_key TEXT,
            ip TEXT,
            update_skipped TEXT,
            trace TEXT
        )
        """
    )
    ensure_frame_columns(conn)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS frame_events (
            id INTEGER PRIMARY KEY,
            frame_id TEXT,
            at TEXT,
            body TEXT
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS frame_events_frame ON frame_events (frame_id, id)")
    normalize_update_hours(conn)
    conn.commit()
    return Store(data, conn)


def hour_text(value: object) -> str | None:
    if not isinstance(value, str) or len(value) != 5 or value[2] != ":":
        return None
    hour, minute = value[:2], value[3:]
    if not (hour.isdigit() and minute.isdigit()):
        return None
    if not (0 <= int(hour) <= 23 and 0 <= int(minute) <= 59):
        return None
    if 1 <= int(hour) <= 12:
        return f"{hour}:00"
    return "01:00"


def normalize_update_hours(conn: sqlite3.Connection) -> None:
    rows = conn.execute("SELECT id, update_time FROM frames WHERE update_time IS NOT NULL").fetchall()
    for frame_id, value in rows:
        hour = hour_text(value)
        if hour and hour != value:
            conn.execute("UPDATE frames SET update_time = ? WHERE id = ?", (hour, frame_id))


FRAME_COLUMNS = (
    "id", "name", "battery", "firmware", "timezone", "update_time", "last_poll",
    "schedule_pending", "timezone_pending", "auto_update", "firmware_update",
    "state", "ha_key", "ip", "update_skipped", "trace",
)


def ensure_frame_columns(conn: sqlite3.Connection) -> None:
    have = {row[1] for row in conn.execute("PRAGMA table_info(frames)")}
    adds = (
        ("auto_update", "INTEGER NOT NULL DEFAULT 1"),
        ("firmware_update", "INTEGER NOT NULL DEFAULT 0"),
        ("state", "TEXT"),
        ("ha_key", "TEXT"),
        ("ip", "TEXT"),
        ("update_skipped", "TEXT"),
        ("trace", "TEXT"),
    )
    for name, decl in adds:
        if name not in have:
            conn.execute(f"ALTER TABLE frames ADD COLUMN {name} {decl}")


class Store:
    def __init__(self, data: Path, conn: sqlite3.Connection) -> None:
        self.data = data
        self.raw_dir = data / "raw"
        self.thumb_dir = data / "thumbs"
        self.preview_dir = data / "previews"
        self.assembled_dir = data / "assembled"
        self.uploads = data / "uploads"
        self.conn = conn
        self.lock = threading.RLock()

    def close(self) -> None:
        self.conn.close()

    def remember(self, image_id: str, raw_path: Path, thumb_path: Path) -> None:
        with self.lock:
            self._remember(image_id, raw_path, thumb_path)

    def _remember(self, image_id: str, raw_path: Path, thumb_path: Path) -> None:
        self.conn.execute(
            "INSERT INTO files (id, raw_path, thumb_path, created_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET raw_path = excluded.raw_path, thumb_path = excluded.thumb_path",
            (image_id, str(raw_path), str(thumb_path), datetime.utcnow().isoformat()),
        )
        self.conn.commit()

    def frame_source(self, image_id: str, week_dir: Path) -> tuple[Path, dict | None] | None:
        """Raw file and style for a picture, including one that is in trash."""
        with self.lock:
            row = self.conn.execute("SELECT src, raw, style_json FROM pictures WHERE id = ?", (image_id,)).fetchone()
            files = self.paths_unlocked(image_id)
        if row is None and files is None:
            return None
        style = None
        if row is not None and isinstance(row[2], str) and row[2]:
            try:
                parsed = json.loads(row[2])
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict):
                style = parsed
        if files is not None and files[0].is_file():
            return files[0], style
        picture = {"id": image_id, "name": image_id, "src": row[0] if row else ""}
        if row is not None and isinstance(row[1], str):
            picture["raw"] = row[1]
        if style:
            picture["style"] = style
        source = self.resolve_source(picture, week_dir)
        if source is None or not source.is_file():
            return None
        return source, style

    def paths(self, image_id: str) -> tuple[Path, Path] | None:
        with self.lock:
            return self.paths_unlocked(image_id)

    def paths_unlocked(self, image_id: str) -> tuple[Path, Path] | None:
        row = self.conn.execute("SELECT raw_path, thumb_path FROM files WHERE id = ?", (image_id,)).fetchone()
        if not row:
            return None
        return Path(row[0]), Path(row[1])

    def store_original(self, image_id: str, body: bytes, content_type: str) -> dict[str, str]:
        del content_type
        if not body or len(body) > 8_000_000:
            raise ValueError("unsupported image")
        from io import BytesIO

        Image.MAX_IMAGE_PIXELS = 24_000_000
        try:
            with Image.open(BytesIO(body)) as checked:
                if checked.format not in ("JPEG", "PNG", "WEBP"):
                    raise ValueError("unsupported image")
                image = checked.convert("RGB")
        except (OSError, ValueError) as exc:
            raise ValueError("unsupported image") from exc
        if image.width < 1 or image.height < 1 or image.width * image.height > 24_000_000:
            raise ValueError("unsupported image")
        if max(image.size) > 8000:
            image.thumbnail((8000, 8000), Image.Resampling.LANCZOS)
        raw_path = self.raw_dir / f"{image_id}.jpg"
        thumb_path = self.thumb_dir / f"{image_id}.jpg"
        temp = raw_path.with_suffix(".jpg.tmp")
        image.save(temp, format="JPEG", quality=90)
        temp.replace(raw_path)
        write_thumb(raw_path, thumb_path, None)
        write_preview(raw_path, self.preview_dir / f"{image_id}.jpg", None)
        with self.lock:
            self._remember(image_id, raw_path, thumb_path)
        return {"raw": f"/raw/{raw_path.name}", "src": f"/thumbs/{thumb_path.name}"}

    def rebuild_thumb(self, image_id: str, style: dict | None) -> None:
        found = self.paths(image_id)
        if not found:
            return
        raw_path, thumb_path = found
        if raw_path.is_file():
            write_thumb(raw_path, thumb_path, style)
            write_preview(raw_path, self.preview_dir / f"{image_id}.jpg", style)

    def delete_picture(self, image_id: str) -> None:
        with self.lock:
            found = self.paths_unlocked(image_id)
            self.conn.execute("DELETE FROM files WHERE id = ?", (image_id,))
            self.conn.commit()
        if not found:
            return
        for path in (*found, self.preview_dir / f"{image_id}.jpg"):
            if path.is_file():
                path.unlink()

    def reconcile(self, picture_ids: set[str]) -> None:
        cutoff = (datetime.utcnow() - timedelta(minutes=2)).isoformat()
        with self.lock:
            rows = self.conn.execute("SELECT id, created_at FROM files").fetchall()
        for image_id, created_at in rows:
            if image_id in picture_ids:
                continue
            if created_at > cutoff:
                continue
            self.delete_picture(image_id)

    def sync_thumbs(self, previous: list[dict], current: list[dict], week_dir: Path) -> bool:
        before = {item.get("id"): transform_sig(item) for item in previous if isinstance(item, dict)}
        changed = False
        for item in current:
            if not isinstance(item, dict):
                continue
            image_id = item.get("id")
            if not isinstance(image_id, str):
                continue
            if before.get(image_id) == transform_sig(item) and self.paths(image_id) is not None:
                continue
            if self.ensure_picture(item, week_dir):
                changed = True
        return changed

    def ensure_picture(self, picture: dict, week_dir: Path) -> bool:
        image_id = picture.get("id")
        if not isinstance(image_id, str):
            return False
        found = self.paths(image_id)
        if found and found[0].is_file():
            raw_path, thumb_path = found
        else:
            source = self.resolve_source(picture, week_dir)
            if source is None:
                return False
            suffix = source.suffix.lower()
            if suffix == ".jpeg":
                suffix = ".jpg"
            if suffix not in {".jpg", ".png", ".webp"}:
                suffix = ".jpg"
            raw_path = self.raw_dir / f"{image_id}{suffix}"
            thumb_path = self.thumb_dir / f"{image_id}.jpg"
            if source.resolve() != raw_path.resolve() and not raw_path.exists():
                shutil.copyfile(source, raw_path)
            if not raw_path.is_file():
                return False
            self.remember(image_id, raw_path, thumb_path)
        style = picture.get("style") if isinstance(picture.get("style"), dict) else None
        write_thumb(raw_path, thumb_path, style)
        write_preview(raw_path, self.preview_dir / f"{image_id}.jpg", style)
        changed = False
        raw_url = f"/raw/{raw_path.name}"
        src_url = f"/thumbs/{thumb_path.name}"
        if picture.get("raw") != raw_url:
            picture["raw"] = raw_url
            changed = True
        src = picture.get("src")
        if not isinstance(src, str) or not src.split("?", 1)[0].startswith("/thumbs/"):
            picture["src"] = src_url
            changed = True
        return changed

    def ensure_preview(self, image_id: str, week_dir: Path) -> Path | None:
        target = self.preview_dir / f"{image_id}.jpg"
        if target.is_file():
            return target
        with self.lock:
            row = self.conn.execute("SELECT name, src, raw, style_json FROM pictures WHERE id = ?", (image_id,)).fetchone()
        if row is None and self.paths(image_id) is None:
            return None
        picture: dict = {"id": image_id, "name": image_id, "src": ""}
        if row is not None:
            picture["name"] = row[0] or image_id
            picture["src"] = row[1] or ""
            if isinstance(row[2], str):
                picture["raw"] = row[2]
            if isinstance(row[3], str) and row[3]:
                try:
                    style = json.loads(row[3])
                except json.JSONDecodeError:
                    style = None
                if isinstance(style, dict):
                    picture["style"] = style
        self.ensure_picture(picture, week_dir)
        return target if target.is_file() else None

    def resolve_source(self, picture: dict, week_dir: Path) -> Path | None:
        for key in ("raw", "src"):
            url = picture.get(key)
            if not isinstance(url, str) or not url:
                continue
            bare = url.split("?", 1)[0]
            if bare.startswith("/"):
                found = self.file_for_url(bare)
                if found and found.is_file() and found.parent not in (self.thumb_dir, self.preview_dir):
                    return found
                continue
            candidate = week_dir / Path(bare).name
            if candidate.is_file():
                return candidate
        return None

    def upsert_frame(self, report: dict) -> None:
        auto = report.get("autoUpdate", True)
        with self.lock:
            self.conn.execute(
                "INSERT INTO frames (id, name, battery, firmware, timezone, update_time, last_poll, "
                "schedule_pending, timezone_pending, auto_update, firmware_update, state, ha_key, ip, update_skipped, trace) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name = excluded.name, battery = excluded.battery, firmware = excluded.firmware, "
                "timezone = excluded.timezone, update_time = excluded.update_time, last_poll = excluded.last_poll, "
                "schedule_pending = excluded.schedule_pending, timezone_pending = excluded.timezone_pending, "
                "auto_update = excluded.auto_update, firmware_update = excluded.firmware_update, state = excluded.state, "
                "ha_key = excluded.ha_key, ip = excluded.ip, update_skipped = excluded.update_skipped, trace = excluded.trace",
                (
                    report["id"],
                    report["name"],
                    int(report["battery"]),
                    report["firmware"],
                    report.get("timezone") or None,
                    report.get("updateTime") or None,
                    report["lastPoll"],
                    1 if report.get("schedulePending") else 0,
                    1 if report.get("timezonePending") else 0,
                    0 if auto is False else 1,
                    1 if report.get("updateFirmware") else 0,
                    report.get("state") or None,
                    report.get("haKey") or None,
                    report.get("ip") or None,
                    report.get("updateSkipped") or None,
                    json.dumps(report["trace"], separators=(",", ":")) if isinstance(report.get("trace"), dict) else None,
                ),
            )
            self.conn.commit()

    def get_frame(self, frame_id: str) -> dict | None:
        with self.lock:
            row = self.conn.execute(
                f"SELECT {', '.join(FRAME_COLUMNS)} FROM frames WHERE id = ?",
                (frame_id,),
            ).fetchone()
        return self._frame_report(row)

    def latest_frame(self) -> dict | None:
        with self.lock:
            row = self.conn.execute(
                f"SELECT {', '.join(FRAME_COLUMNS)} FROM frames ORDER BY last_poll DESC LIMIT 1"
            ).fetchone()
        return self._frame_report(row)

    def _frame_report(self, row) -> dict | None:
        if row is None:
            return None
        data = dict(zip(FRAME_COLUMNS, row))
        report = {
            "id": data["id"],
            "name": data["name"],
            "battery": data["battery"],
            "firmware": data["firmware"],
            "lastPoll": data["last_poll"],
            "autoUpdate": data["auto_update"] is None or bool(data["auto_update"]),
            "updateFirmware": bool(data["firmware_update"]),
        }
        if data["timezone"]:
            report["timezone"] = data["timezone"]
        if data["update_time"]:
            report["updateTime"] = hour_text(data["update_time"]) or data["update_time"]
        if data["schedule_pending"]:
            report["schedulePending"] = True
        if data["timezone_pending"]:
            report["timezonePending"] = True
        if data["state"]:
            report["state"] = data["state"]
        if data["ha_key"]:
            report["haKey"] = data["ha_key"]
        if data["ip"]:
            report["ip"] = data["ip"]
        if data["update_skipped"]:
            report["updateSkipped"] = data["update_skipped"]
        report["trace"] = None
        if isinstance(data["trace"], str) and data["trace"]:
            try:
                parsed = json.loads(data["trace"])
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict):
                report["trace"] = parsed
        return report

    def delete_frame(self, frame_id: str) -> None:
        with self.lock:
            self.conn.execute("DELETE FROM frame_events WHERE frame_id = ?", (frame_id,))
            self.conn.execute("DELETE FROM frames WHERE id = ?", (frame_id,))
            self.conn.commit()

    def debug_enabled(self) -> bool:
        return self.meta_get("debug") == "1"

    def set_debug(self, enabled: bool) -> None:
        self.meta_set("debug", "1" if enabled else "0")
        if enabled:
            return
        with self.lock:
            self.conn.execute("DELETE FROM frame_events")
            self.conn.execute("UPDATE frames SET trace = NULL")
            self.conn.commit()

    def add_frame_event(self, frame_id: str, at: str, body: dict) -> None:
        with self.lock:
            self.conn.execute(
                "INSERT INTO frame_events (frame_id, at, body) VALUES (?, ?, ?)",
                (frame_id, at, json.dumps(body, separators=(",", ":"))),
            )
            self.conn.commit()

    def frame_events(self, frame_id: str, limit: int = 100) -> list[dict]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT at, body FROM frame_events WHERE frame_id = ? ORDER BY id DESC LIMIT ?",
                (frame_id, limit),
            ).fetchall()
        events = []
        for at, raw in reversed(rows):
            try:
                body = json.loads(raw) if isinstance(raw, str) else None
            except json.JSONDecodeError:
                continue
            if not isinstance(body, dict):
                continue
            strings = body.get("events")
            events.append(
                {
                    "at": at,
                    "decision": body.get("decision") if isinstance(body.get("decision"), str) else "",
                    "reason": body.get("reason") if isinstance(body.get("reason"), str) else "",
                    "clock": body.get("clock") if isinstance(body.get("clock"), str) else "",
                    "wake": body.get("wake") if isinstance(body.get("wake"), str) else "",
                    "sleepSeconds": body.get("sleepSeconds") if isinstance(body.get("sleepSeconds"), int) else None,
                    "events": [item for item in strings if isinstance(item, str)] if isinstance(strings, list) else [],
                }
            )
        return events

    def import_devices(self, devices: dict) -> None:
        if self.meta_get("devices_imported") == "1":
            return
        for frame_id, report in devices.items():
            if not isinstance(frame_id, str) or not isinstance(report, dict):
                continue
            if not isinstance(report.get("lastPoll"), str):
                continue
            battery = report.get("battery")
            if not isinstance(battery, int):
                continue
            self.upsert_frame(
                {
                    "id": frame_id,
                    "name": report.get("name") or "Wally",
                    "battery": battery,
                    "firmware": report.get("firmware") or "00.00.00",
                    "timezone": report.get("timezone"),
                    "updateTime": report.get("updateTime"),
                    "lastPoll": report["lastPoll"],
                    "schedulePending": report.get("schedulePending") is True,
                    "timezonePending": report.get("timezonePending") is True,
                }
            )
        self.meta_set("devices_imported", "1")

    def plan_assignments(self, today: str) -> bool:
        """Apply the saved picture plan for this calendar day. Past days become used."""
        if not DAY.fullmatch(today):
            return False
        with self.lock:
            random_on = self.conn.execute("SELECT value FROM meta WHERE key = 'random_if_empty'").fetchone()
            auto_on = self.conn.execute("SELECT value FROM meta WHERE key = 'auto_populate'").fetchone()
            random_if_empty = bool(random_on) and random_on[0] == "1"
            auto_populate = bool(auto_on) and auto_on[0] == "1"
            if not random_if_empty and not auto_populate:
                return False
            library = self.export_library()
            planned = plan_days(library, today, random_if_empty=random_if_empty, auto_populate=auto_populate)
            if (
                planned["assigned"] == library.get("assigned")
                and set(planned["usedIds"]) == set(library.get("usedIds") or [])
                and planned["weekHold"] == (library.get("weekHold") or {})
            ):
                return False
            self.conn.execute("BEGIN")
            try:
                self.conn.execute("DELETE FROM assignments")
                self.conn.execute("DELETE FROM week_hold")
                self.conn.execute("UPDATE pictures SET used = 0")
                for day, image_id in planned["assigned"].items():
                    self.conn.execute("INSERT INTO assignments (day, picture_id) VALUES (?, ?)", (day, image_id))
                for day, image_id in planned["weekHold"].items():
                    self.conn.execute("INSERT INTO week_hold (day, picture_id) VALUES (?, ?)", (day, image_id))
                for image_id in planned["usedIds"]:
                    self.conn.execute("UPDATE pictures SET used = 1 WHERE id = ?", (image_id,))
                self.conn.execute("COMMIT")
            except Exception:
                self.conn.execute("ROLLBACK")
                raise
        return True

    def set_picture_plan(self, random_if_empty: bool, auto_populate: bool, today: str) -> dict:
        with self.lock:
            for key, enabled in (("random_if_empty", random_if_empty), ("auto_populate", auto_populate)):
                self.conn.execute(
                    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, "1" if enabled else "0"),
                )
            self.conn.commit()
        self.plan_assignments(today)
        return self.export_library()

    def meta_get(self, key: str) -> str | None:
        with self.lock:
            row = self.conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row[0] if row else None

    def meta_set(self, key: str, value: str) -> None:
        with self.lock:
            self.conn.execute(
                "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )
            self.conn.commit()

    def import_library(self, data: dict) -> None:
        pictures = data.get("pictures") if isinstance(data.get("pictures"), list) else []
        assigned = data.get("assigned") if isinstance(data.get("assigned"), dict) else {}
        used = set(data.get("usedIds") or [])
        trashed = set(data.get("trashed") or [])
        order = [item for item in (data.get("order") or []) if isinstance(item, str)]
        overlay_on = set(data.get("overlayOn") or [])
        overlay_off = set(data.get("overlayOff") or [])
        week_hold = data.get("weekHold") if isinstance(data.get("weekHold"), dict) else {}
        overlay = data.get("overlay") if isinstance(data.get("overlay"), dict) else {"enabled": True, "templateId": "margin", "html": ""}
        rank = {image_id: index for index, image_id in enumerate(order)}
        with self.lock:
            self.conn.execute("BEGIN")
            try:
                self.conn.execute("DELETE FROM pictures")
                self.conn.execute("DELETE FROM assignments")
                self.conn.execute("DELETE FROM overlay_overrides")
                self.conn.execute("DELETE FROM week_hold")
                for index, picture in enumerate(pictures):
                    if not isinstance(picture, dict) or not isinstance(picture.get("id"), str):
                        continue
                    image_id = picture["id"]
                    style = picture.get("style") if isinstance(picture.get("style"), dict) else None
                    self.conn.execute(
                        "INSERT INTO pictures (id, name, src, raw, style_json, sort_order, trashed, used) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            image_id,
                            str(picture.get("name") or image_id),
                            str(picture.get("src") or ""),
                            picture.get("raw") if isinstance(picture.get("raw"), str) else None,
                            json.dumps(style) if style else None,
                            rank.get(image_id, len(rank) + index),
                            1 if image_id in trashed else 0,
                            1 if image_id in used else 0,
                        ),
                    )
                    if image_id in overlay_on:
                        self.conn.execute("INSERT INTO overlay_overrides (picture_id, forced_on) VALUES (?, 1)", (image_id,))
                    elif image_id in overlay_off:
                        self.conn.execute("INSERT INTO overlay_overrides (picture_id, forced_on) VALUES (?, 0)", (image_id,))
                for day, image_id in assigned.items():
                    if isinstance(day, str) and isinstance(image_id, str):
                        self.conn.execute("INSERT OR REPLACE INTO assignments (day, picture_id) VALUES (?, ?)", (day, image_id))
                for day, image_id in week_hold.items():
                    if isinstance(day, str) and isinstance(image_id, str):
                        self.conn.execute("INSERT OR REPLACE INTO week_hold (day, picture_id) VALUES (?, ?)", (day, image_id))
                self.conn.execute(
                    "INSERT INTO meta (key, value) VALUES ('overlay', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (json.dumps(overlay),),
                )
                self.conn.execute("COMMIT")
            except Exception:
                self.conn.execute("ROLLBACK")
                raise

    def export_library(self) -> dict:
        with self.lock:
            pictures = self.conn.execute(
                "SELECT id, name, src, raw, style_json, sort_order, trashed, used FROM pictures ORDER BY sort_order, id"
            ).fetchall()
            assigned = self.conn.execute("SELECT day, picture_id FROM assignments ORDER BY day").fetchall()
            overrides = self.conn.execute("SELECT picture_id, forced_on FROM overlay_overrides").fetchall()
            holds = self.conn.execute("SELECT day, picture_id FROM week_hold ORDER BY day").fetchall()
            overlay_row = self.conn.execute("SELECT value FROM meta WHERE key = 'overlay'").fetchone()
            random_row = self.conn.execute("SELECT value FROM meta WHERE key = 'random_if_empty'").fetchone()
            auto_row = self.conn.execute("SELECT value FROM meta WHERE key = 'auto_populate'").fetchone()
        overlay = {"enabled": True, "templateId": "margin", "html": ""}
        if overlay_row:
            try:
                parsed = json.loads(overlay_row[0])
                if isinstance(parsed, dict):
                    overlay = parsed
            except json.JSONDecodeError:
                pass
        exported = []
        used_ids = []
        trashed = []
        order = []
        for image_id, name, src, raw, style_json, _order, is_trashed, is_used in pictures:
            item = {"id": image_id, "name": name, "src": src}
            if raw:
                item["raw"] = raw
            if style_json:
                try:
                    style = json.loads(style_json)
                except json.JSONDecodeError:
                    style = None
                if isinstance(style, dict):
                    item["style"] = style
            exported.append(item)
            order.append(image_id)
            if is_used:
                used_ids.append(image_id)
            if is_trashed:
                trashed.append(image_id)
        return {
            "pictures": exported,
            "assigned": {day: image_id for day, image_id in assigned},
            "usedIds": used_ids,
            "trashed": trashed,
            "order": order,
            "overlayOff": [image_id for image_id, forced in overrides if not forced],
            "overlayOn": [image_id for image_id, forced in overrides if forced],
            "overlay": overlay,
            "weekHold": {day: image_id for day, image_id in holds},
            "randomIfEmpty": bool(random_row and random_row[0] == "1"),
            "autoPopulate": bool(auto_row and auto_row[0] == "1"),
        }

    def migrate_json_once(self, library_path: Path, week_dir: Path) -> None:
        if self.meta_get("library_imported") == "1":
            return
        data: dict = {}
        if library_path.is_file():
            try:
                parsed = json.loads(library_path.read_text())
                if isinstance(parsed, dict):
                    data = parsed
            except (OSError, json.JSONDecodeError):
                data = {}
        pictures = data.get("pictures") if isinstance(data.get("pictures"), list) else []
        changed = False
        for picture in pictures:
            if isinstance(picture, dict) and self.ensure_picture(picture, week_dir):
                changed = True
        if changed:
            data["pictures"] = pictures
        self.import_library(data)
        self.meta_set("library_imported", "1")

    def snapshot(self) -> dict:
        tables = []
        with self.lock:
            for name in TABLE_ORDER:
                spec = TABLES[name]
                columns = spec["columns"]
                sql = f"SELECT {', '.join(columns)} FROM {name} ORDER BY {spec['order']}"
                cursor = self.conn.execute(sql)
                rows = [dict(zip(columns, row)) for row in cursor.fetchall()]
                tables.append(
                    {
                        "name": name,
                        "columns": list(columns),
                        "primaryKey": list(spec["pk"]),
                        "ints": sorted(spec["ints"]),
                        "optional": sorted(spec["optional"]),
                        "rows": rows,
                    }
                )
        return {"tables": tables}

    def edit_table(self, payload: dict) -> list[Path]:
        """Insert, update, or delete catalog rows. Returns files to unlink after commit."""
        if not isinstance(payload, dict):
            raise ValueError("Missing edit")
        op = payload.get("op")
        name = payload.get("table")
        spec = TABLES.get(name) if isinstance(name, str) else None
        if spec is None or op not in ("insert", "update", "delete"):
            raise ValueError("Unknown table")
        doomed: list[Path] = []
        with self.lock:
            self.conn.execute("BEGIN")
            try:
                if op == "insert":
                    self._insert_row(spec, name, payload.get("values"))
                elif op == "update":
                    self._update_row(spec, name, payload.get("key"), payload.get("values"))
                else:
                    self._delete_rows(spec, name, payload.get("keys"), doomed)
                self.conn.execute("COMMIT")
            except sqlite3.IntegrityError:
                self.conn.execute("ROLLBACK")
                raise ValueError("A row with that key already exists")
            except Exception:
                self.conn.execute("ROLLBACK")
                raise
        return doomed

    def _clean_cell(self, spec: dict, column: str, value: object) -> object:
        if column not in spec["columns"]:
            raise ValueError("Unknown column")
        optional = column in spec["optional"]
        if value is None or value == "":
            if optional:
                return None
            raise ValueError(f"{column} is empty")
        if column in spec["ints"]:
            if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != float(value):
                raise ValueError(f"{column} needs a whole number")
            number = int(value)
            if column in spec["flags"] and number not in (0, 1):
                raise ValueError(f"{column} is 0 or 1")
            if abs(number) > 1_000_000:
                raise ValueError(f"{column} is out of range")
            return number
        if not isinstance(value, str):
            raise ValueError(f"{column} needs text")
        text = value.replace("\x00", "")
        if len(text) > 200_000:
            raise ValueError(f"{column} is too long")
        if any(ord(ch) < 32 and ch not in "\n\r\t" for ch in text):
            raise ValueError(f"{column} has invalid characters")
        if column == "day" and not DAY.fullmatch(text):
            raise ValueError("day is YYYY-MM-DD")
        if column == "style_json":
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError:
                raise ValueError("style_json is not valid JSON")
            if not isinstance(parsed, dict):
                raise ValueError("style_json must be a JSON object")
        return text

    def _row_values(self, spec: dict, raw: object) -> dict:
        if not isinstance(raw, dict):
            raise ValueError("Missing values")
        return {column: self._clean_cell(spec, column, raw.get(column)) for column in spec["columns"]}

    def _pk_values(self, spec: dict, raw: object) -> tuple:
        if not isinstance(raw, dict):
            raise ValueError("Missing key")
        return tuple(self._clean_cell(spec, column, raw.get(column)) for column in spec["pk"])

    def _insert_row(self, spec: dict, name: str, raw: object) -> None:
        values = self._row_values(spec, raw)
        columns = spec["columns"]
        marks = ", ".join("?" for _ in columns)
        self.conn.execute(
            f"INSERT INTO {name} ({', '.join(columns)}) VALUES ({marks})",
            tuple(values[column] for column in columns),
        )

    def _update_row(self, spec: dict, name: str, key: object, raw: object) -> None:
        old = self._pk_values(spec, key)
        values = self._row_values(spec, raw)
        if name == "pictures" and values["id"] != old[0]:
            self._retarget_picture(old[0], values["id"])
        assignments = ", ".join(f"{column} = ?" for column in spec["columns"])
        where = " AND ".join(f"{column} = ?" for column in spec["pk"])
        cursor = self.conn.execute(
            f"UPDATE {name} SET {assignments} WHERE {where}",
            tuple(values[column] for column in spec["columns"]) + old,
        )
        if cursor.rowcount != 1:
            raise ValueError("That row changed or was deleted")

    def _delete_rows(self, spec: dict, name: str, raw: object, doomed: list[Path]) -> None:
        if not isinstance(raw, list) or not raw or len(raw) > 200:
            raise ValueError("Select a row")
        for item in raw:
            key = self._pk_values(spec, item)
            if name == "pictures":
                self._drop_picture(key[0], doomed)
                continue
            if name == "files":
                found = self.conn.execute("SELECT raw_path, thumb_path FROM files WHERE id = ?", (key[0],)).fetchone()
                if found:
                    doomed.extend(path for path in (self._owned_path(found[0]), self._owned_path(found[1])) if path)
            elif name == "assemblies":
                found = self.conn.execute("SELECT path FROM assemblies WHERE day = ?", (key[0],)).fetchone()
                if found:
                    path = self._owned_path(found[0])
                    if path:
                        doomed.append(path)
            where = " AND ".join(f"{column} = ?" for column in spec["pk"])
            cursor = self.conn.execute(f"DELETE FROM {name} WHERE {where}", key)
            if cursor.rowcount != 1:
                raise ValueError("That row changed or was deleted")

    def _retarget_picture(self, old: str, new: str) -> None:
        for table in ("assignments", "overlay_overrides", "week_hold", "assemblies"):
            self.conn.execute(f"UPDATE {table} SET picture_id = ? WHERE picture_id = ?", (new, old))
        self.conn.execute("UPDATE files SET id = ? WHERE id = ?", (new, old))

    def _drop_picture(self, image_id: str, doomed: list[Path]) -> None:
        found = self.conn.execute("SELECT raw_path, thumb_path FROM files WHERE id = ?", (image_id,)).fetchone()
        cursor = self.conn.execute("DELETE FROM pictures WHERE id = ?", (image_id,))
        if cursor.rowcount != 1:
            raise ValueError("That row changed or was deleted")
        self.conn.execute("DELETE FROM assignments WHERE picture_id = ?", (image_id,))
        self.conn.execute("DELETE FROM overlay_overrides WHERE picture_id = ?", (image_id,))
        self.conn.execute("DELETE FROM week_hold WHERE picture_id = ?", (image_id,))
        self.conn.execute("UPDATE assemblies SET picture_id = NULL WHERE picture_id = ?", (image_id,))
        self.conn.execute("DELETE FROM files WHERE id = ?", (image_id,))
        if found:
            doomed.extend(path for path in (self._owned_path(found[0]), self._owned_path(found[1])) if path)
        preview = self.preview_dir / f"{image_id}.jpg"
        if preview.is_file():
            doomed.append(preview)

    def _owned_path(self, raw: object) -> Path | None:
        if not isinstance(raw, str) or not raw:
            return None
        path = Path(raw)
        if not path.is_absolute():
            return None
        resolved = path.resolve()
        for root in (self.raw_dir, self.thumb_dir, self.preview_dir, self.assembled_dir, self.uploads):
            try:
                resolved.relative_to(root.resolve())
            except ValueError:
                continue
            return resolved
        return None

    def adopt_library(self, library_path: Path, week_dir: Path) -> bool:
        """Give every existing picture a raw file and a thumbnail. Returns True if the document changed."""
        try:
            data = json.loads(library_path.read_text())
        except (OSError, json.JSONDecodeError):
            return False
        pictures = data.get("pictures")
        if not isinstance(pictures, list):
            return False
        changed = False
        for picture in pictures:
            if isinstance(picture, dict) and self.ensure_picture(picture, week_dir):
                changed = True
        if changed:
            library_path.write_text(json.dumps(data, indent=2) + "\n")
        return changed

    def file_for_url(self, url: str) -> Path | None:
        for prefix, root in (
            ("/raw/", self.raw_dir),
            ("/thumbs/", self.thumb_dir),
            ("/previews/", self.preview_dir),
            ("/assembled/", self.assembled_dir),
            ("/uploads/", self.uploads),
        ):
            if not url.startswith(prefix):
                continue
            name = url.removeprefix(prefix)
            if not name or "/" in name or name.startswith("."):
                return None
            path = (root / name).resolve()
            try:
                path.relative_to(root.resolve())
            except ValueError:
                return None
            return path
        return None

    def write_assembly(self, day: str, body: bytes, picture_id: str) -> Path:
        target = self.assembled_dir / f"{day}.jpg"
        temp = target.with_suffix(".jpg.tmp")
        temp.write_bytes(body)
        temp.replace(target)
        with self.lock:
            self.conn.execute(
                "INSERT INTO assemblies (day, path, picture_id, built_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(day) DO UPDATE SET path = excluded.path, picture_id = excluded.picture_id, built_at = excluded.built_at",
                (day, str(target), picture_id, datetime.utcnow().isoformat()),
            )
            self.conn.commit()
        return target

    def purge_before(self, monday: str) -> None:
        with self.lock:
            rows = self.conn.execute("SELECT day, path FROM assemblies WHERE day < ?", (monday,)).fetchall()
            for day, path in rows:
                file = Path(path)
                if file.is_file():
                    file.unlink()
                self.conn.execute("DELETE FROM assemblies WHERE day = ?", (day,))
            self.conn.commit()
        if self.assembled_dir.is_dir():
            for file in self.assembled_dir.glob("*.jpg"):
                if file.stem < monday:
                    file.unlink()


def transform_sig(picture: dict) -> str:
    style = picture.get("style") if isinstance(picture.get("style"), dict) else None
    if not style:
        return "cover"
    kept = {key: style.get(key) for key in ("scale", "zoom", "panX", "panY", "rotation", "mirror", "background")}
    return json.dumps(kept, sort_keys=True)


def write_thumb(raw_path: Path, thumb_path: Path, style: dict | None) -> None:
    framed = frame_image(raw_path, style, THUMB_W, THUMB_H)
    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    temp = thumb_path.with_suffix(".jpg.tmp")
    framed.save(temp, format="JPEG", quality=80)
    temp.replace(thumb_path)


def write_preview(raw_path: Path, preview_path: Path, style: dict | None) -> None:
    """Panel-sized frame for the portal. Transforms only, no dither."""
    framed = frame_image(raw_path, style, PANEL_W, PANEL_H)
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    temp = preview_path.with_suffix(".jpg.tmp")
    framed.save(temp, format="JPEG", quality=90)
    temp.replace(preview_path)


def frame_w6p(raw_path: Path, style: dict | None) -> bytes:
    """Packed W6P1 file. The frame copies this buffer and does no further work."""
    return pack_framed(frame_image(raw_path, style, PANEL_W, PANEL_H), style)


def pack_framed(framed: Image.Image, style: dict | None) -> bytes:
    """Dither an image that already has its crop and overlay. Do not transform it again."""
    import epaper_convert as convert

    payload = dict(style or {})
    payload["scale"] = "cover"
    payload.setdefault("preset", "balanced")
    settings = convert.Settings.from_dict(payload)
    settings.scale = "cover"
    settings.rotation = 0
    settings.mirror = False
    settings.zoom = 1
    settings.pan_x = 0
    settings.pan_y = 0
    converted = convert.convert(framed, settings)
    return convert.build_w6p(converted.indexes)


def thumb_jpeg(image: Image.Image) -> bytes:
    """300×400 week thumbnail. Same compression as the image-grid thumbs."""
    from io import BytesIO

    thumb = image.resize((THUMB_W, THUMB_H), Image.Resampling.LANCZOS)
    out = BytesIO()
    thumb.convert("RGB").save(out, format="JPEG", quality=80)
    return out.getvalue()


def frame_jpeg(raw_path: Path, style: dict | None) -> bytes:
    return thumb_jpeg(frame_image(raw_path, style, PANEL_W, PANEL_H))


def apply_preset(framed: Image.Image, style: dict | None) -> Image.Image:
    """Dither the framed photo. The thumbnail path does not call this."""
    try:
        import epaper_convert as convert
    except Exception as exc:
        print(f"Preset skipped: {exc}", flush=True)
        return framed
    payload = dict(style or {})
    payload["scale"] = "cover"
    payload.setdefault("preset", "balanced")
    try:
        settings = convert.Settings.from_dict(payload)
        settings.scale = "cover"
        converted = convert.convert(framed, settings)
        return convert.indexes_to_image(converted.indexes, PANEL_W, PANEL_H, convert.COMMAND)
    except Exception as exc:
        print(f"Preset skipped: {exc}", flush=True)
        return framed


def frame_image(raw_path: Path, style: dict | None, width: int, height: int) -> Image.Image:
    with Image.open(raw_path) as source:
        image = source.convert("RGB")
    style = style or {}
    rotation = int(style.get("rotation") or 0) % 360
    if rotation:
        image = image.rotate(-rotation, expand=True, resample=Image.Resampling.BICUBIC)
    if style.get("mirror") is True:
        image = ImageOps.mirror(image)
    scale = style.get("scale") if style else None
    if scale not in ("cover", "fit", "custom"):
        scale = "cover"
    background = COLORS.get(str(style.get("background") or "white"), COLORS["white"])
    if scale == "fit":
        return _fit(image, width, height, background)
    if scale == "custom":
        return _custom(image, width, height, background, style)
    return _cover(image, width, height)


def _cover(image: Image.Image, width: int, height: int) -> Image.Image:
    scale = max(width / image.width, height / image.height)
    resized = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.LANCZOS)
    left = max(0, (resized.width - width) // 2)
    top = max(0, (resized.height - height) // 2)
    return resized.crop((left, top, left + width, top + height))


def _fit(image: Image.Image, width: int, height: int, background: tuple[int, int, int]) -> Image.Image:
    scale = min(width / image.width, height / image.height)
    resized = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (width, height), background)
    canvas.paste(resized, ((width - resized.width) // 2, (height - resized.height) // 2))
    return canvas


def _custom(image: Image.Image, width: int, height: int, background: tuple[int, int, int], style: dict) -> Image.Image:
    # Editor zoom and pan are in 1200×1600 space. Scale them with the output.
    factor = width / PANEL_W
    zoom = float(style.get("zoom") or 1) * factor
    pan_x = float(style.get("panX") or 0) * factor
    pan_y = float(style.get("panY") or 0) * factor
    resized = image.resize((max(1, round(image.width * zoom)), max(1, round(image.height * zoom))), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (width, height), background)
    _paste(canvas, resized, round(pan_x), round(pan_y))
    return canvas


def _paste(canvas: Image.Image, image: Image.Image, x: int, y: int) -> None:
    left = max(x, 0)
    top = max(y, 0)
    right = min(x + image.width, canvas.width)
    bottom = min(y + image.height, canvas.height)
    if right <= left or bottom <= top:
        return
    crop = image.crop((left - x, top - y, right - x, bottom - y))
    canvas.paste(crop, (left, top))
