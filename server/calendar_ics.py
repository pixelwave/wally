"""Read a public iCal feed. A private Apple calendar has no URL the portal can open."""

from __future__ import annotations

import ipaddress
import socket
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from urllib.parse import urlsplit, urlunsplit
from zoneinfo import ZoneInfo

_CACHE: dict[str, tuple[float, str]] = {}
_TTL = 600
_LIMIT = 1_500_000


def canonical_url(raw: str) -> str:
    """https form of a public calendar link, with no fragment. This does not resolve DNS."""
    text = raw.strip()
    if text.startswith("webcal://"):
        text = "https://" + text[len("webcal://") :]
    elif text.startswith("webcals://"):
        text = "https://" + text[len("webcals://") :]
    parts = urlsplit(text)
    host = parts.hostname or ""
    if parts.scheme != "https" or not host or parts.username or parts.password:
        raise ValueError("Use a public https or webcal link")
    return urlunsplit((parts.scheme, parts.netloc, parts.path, parts.query, ""))


def _require_public_host(host: str) -> None:
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("That calendar address could not be found") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise ValueError("That calendar address is not public")


def public_url(raw: str) -> str:
    current = canonical_url(raw)
    _require_public_host(urlsplit(current).hostname or "")
    return current


class _PublicRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public_url(urllib.request.urljoin(req.full_url, newurl))
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_ics(url: str) -> str:
    current = canonical_url(url)
    cached = _CACHE.get(current)
    # A cached feed was already accepted as a public calendar. Skip DNS until it expires.
    if cached and time.monotonic() - cached[0] < _TTL:
        return cached[1]
    _require_public_host(urlsplit(current).hostname or "")
    opener = urllib.request.build_opener(_PublicRedirect)
    request = urllib.request.Request(current, headers={"User-Agent": "Wally"})
    try:
        with opener.open(request, timeout=12) as response:
            body = response.read(_LIMIT + 1)
    except urllib.error.HTTPError as exc:
        raise ValueError("That calendar did not respond") from exc
    except ValueError:
        raise
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ValueError("That calendar did not respond") from exc
    if len(body) > _LIMIT:
        raise ValueError("That calendar is too large")
    text = body.decode("utf-8", "replace")
    if "BEGIN:VCALENDAR" not in text.upper():
        raise ValueError("That link is not a public iCal calendar")
    _CACHE[current] = (time.monotonic(), text)
    return text


def _unfold(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw.startswith((" ", "\t")) and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    return lines


def _unescape(value: str) -> str:
    return value.replace("\\n", " ").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\").strip()


def _prop(line: str) -> tuple[str, dict[str, str], str]:
    name, _, value = line.partition(":")
    parts = name.split(";")
    params: dict[str, str] = {}
    for part in parts[1:]:
        key, _, param = part.partition("=")
        params[key.upper()] = param
    return parts[0].upper(), params, value


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name or "UTC")
    except Exception:
        return ZoneInfo("UTC")


def _stamp(value: str, params: dict[str, str], zone_name: str) -> tuple[datetime, bool] | None:
    text = value.strip()
    if not text:
        return None
    all_day = params.get("VALUE", "").upper() == "DATE" or (len(text) == 8 and "T" not in text)
    try:
        if all_day:
            day = datetime.strptime(text[:8], "%Y%m%d")
            return day.replace(tzinfo=_zone(zone_name)), True
        if text.endswith("Z"):
            moment = datetime.strptime(text, "%Y%m%dT%H%M%S%z")
        else:
            moment = datetime.strptime(text[:15], "%Y%m%dT%H%M%S")
            moment = moment.replace(tzinfo=_zone(params.get("TZID") or zone_name))
    except ValueError:
        return None
    return moment, False


def _events(text: str) -> list[dict]:
    found: list[dict] = []
    current: dict | None = None
    for line in _unfold(text):
        upper = line.upper()
        if upper == "BEGIN:VEVENT":
            current = {}
            continue
        if upper == "END:VEVENT":
            if current and current.get("start"):
                found.append(current)
            current = None
            continue
        if current is None or ":" not in line:
            continue
        name, params, value = _prop(line)
        if name == "DTSTART":
            current["start"] = (params, value)
        elif name == "SUMMARY":
            current["title"] = _unescape(value)
        elif name == "RRULE":
            current["rrule"] = value
        elif name == "EXDATE":
            current.setdefault("exdates", []).append((params, value))
    return found


def _rule(value: str) -> dict[str, str]:
    rule: dict[str, str] = {}
    for part in value.split(";"):
        key, _, item = part.partition("=")
        rule[key.upper()] = item
    return rule


def _until(value: str, zone: ZoneInfo) -> datetime | None:
    parsed = _stamp(value, {}, "UTC")
    if parsed is None:
        return None
    moment, _all_day = parsed
    return moment.astimezone(zone)


def _covers(start: datetime, rule: dict[str, str], exdates: set[str], day: date, zone: ZoneInfo) -> bool:
    local = start.astimezone(zone)
    if local.date() == day:
        return True
    if not rule or day < local.date():
        return False
    freq = rule.get("FREQ", "").upper()
    interval = max(1, int(rule.get("INTERVAL") or "1"))
    until = _until(rule["UNTIL"], zone) if rule.get("UNTIL") else None
    count = int(rule["COUNT"]) if rule.get("COUNT", "").isdigit() else None
    if until and datetime(day.year, day.month, day.day, tzinfo=zone) > until:
        return False
    if freq == "DAILY":
        delta = (day - local.date()).days
        return delta % interval == 0 and (count is None or delta // interval < count)
    if freq == "WEEKLY":
        days = rule.get("BYDAY", "")
        names = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
        allowed = {names.index(item) for item in days.split(",") if item in names} or {local.weekday()}
        if day.weekday() not in allowed:
            return False
        weeks = (day - local.date()).days // 7
        hit = weeks % interval == 0 and (count is None or weeks // interval < count)
        return hit and day.isoformat().replace("-", "") not in exdates
    if freq == "YEARLY":
        if (day.month, day.day) != (local.month, local.day):
            return False
        years = day.year - local.year
        return years % interval == 0 and (count is None or years // interval < count)
    if freq == "MONTHLY":
        if day.day != local.day:
            return False
        months = (day.year - local.year) * 12 + day.month - local.month
        return months >= 0 and months % interval == 0 and (count is None or months // interval < count)
    return False


def events_between(url: str, start: date, end: date, zone_name: str) -> list[dict[str, str]]:
    text = fetch_ics(url)
    zone = _zone(zone_name)
    rows: list[dict[str, str]] = []
    for item in _events(text):
        params, value = item["start"]
        parsed = _stamp(value, params, zone_name)
        if parsed is None:
            continue
        moment, all_day = parsed
        rule = _rule(item.get("rrule") or "")
        excluded = set()
        for ex_params, ex_value in item.get("exdates") or []:
            ex = _stamp(ex_value.split(",")[0], ex_params, zone_name)
            if ex:
                excluded.add(ex[0].astimezone(zone).date().strftime("%Y%m%d"))
        title = item.get("title") or "Busy"
        day = start
        while day <= end:
            if _covers(moment, rule, excluded, day, zone):
                local = moment.astimezone(zone)
                rows.append(
                    {
                        "date": day.isoformat(),
                        "time": "" if all_day else local.strftime("%H:%M"),
                        "title": title,
                        "allDay": "1" if all_day else "0",
                    }
                )
            day += timedelta(days=1)
    rows.sort(key=lambda row: (row["date"], row["allDay"], row["time"]))
    return rows


def events_on(url: str, day: str, zone_name: str, limit: int = 3) -> list[dict[str, str]]:
    when = date.fromisoformat(day)
    found = [row for row in events_between(url, when, when, zone_name) if row["date"] == day]
    return found[:limit]


def event_on(url: str, day: str, zone_name: str) -> dict[str, str] | None:
    found = events_on(url, day, zone_name, 1)
    return found[0] if found else None
