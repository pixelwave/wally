"""Draw the portal overlay onto a transformed 1200×1600 frame, then the caller dithers it."""

from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OVERLAY_SOURCE = ROOT / "apps" / "web" / "src" / "overlay.ts"
PANEL = (1200, 1600)
WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
EVENTS = [
    ("11:00", "Gallery walk"),
    ("09:30", "Studio visit"),
    ("16:00", "Paper delivery"),
    ("13:00", "Client review"),
    ("10:00", "Print check"),
    ("18:30", "Opening"),
    ("12:00", "Market"),
]
BUILTIN_NAMES = {
    "tiles": "TILES",
    "margin": "MARGIN",
    "forecast": "FORECAST",
    "field": "FIELD",
}

FONT_FILES = (
    ("dejavu-serif.ttf", Path("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"), "Iowan Fig", "400", "normal", "truetype"),
    ("dejavu-sans.ttf", Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"), "Inter Variable", "100 900", "normal", "truetype"),
)


def builtin_html(template_id: str) -> str:
    name = BUILTIN_NAMES.get(template_id or "margin", "MARGIN")
    try:
        text = OVERLAY_SOURCE.read_text()
    except OSError:
        return ""
    match = re.search(rf"const {name} = `([\s\S]*?)`;\n", text)
    return match.group(1) if match else ""


def overlay_html(library: dict, image_id: str) -> str:
    overlay = library.get("overlay") if isinstance(library.get("overlay"), dict) else {}
    enabled = overlay.get("enabled") is not False
    forced_on = image_id in (library.get("overlayOn") or [])
    forced_off = image_id in (library.get("overlayOff") or [])
    if not (forced_on or (enabled and not forced_off)):
        return ""
    html = overlay.get("html") if isinstance(overlay.get("html"), str) else ""
    html = html.strip()
    if not html:
        html = builtin_html(str(overlay.get("templateId") or "margin"))
    return html.strip()


def overlay_values(day: str, events: list[tuple[str, str]] | None = None) -> dict[str, str]:
    date = datetime.strptime(day, "%Y-%m-%d")
    index = (date.weekday() + 1) % 7
    slots = list(events)[:3] if events is not None else [EVENTS[index]]
    while len(slots) < 3:
        slots.append(("", ""))
    event_time, event_title = slots[0]
    values = {
        "weekday": WEEKDAYS[index],
        "weekday.short": WEEKDAYS_SHORT[index],
        "day": str(date.day),
        "month": MONTHS[date.month - 1],
        "month.short": MONTHS_SHORT[date.month - 1],
        "year": str(date.year),
        "city": "",
        "region": "",
        "country": "",
        "event.time": event_time,
        "event.title": event_title,
        "event.1.time": slots[0][0],
        "event.1.title": slots[0][1],
        "event.2.time": slots[1][0],
        "event.2.title": slots[1][1],
        "event.3.time": slots[2][0],
        "event.3.title": slots[2][1],
        "temp": "14°",
        "condition": "Partly cloudy",
        "rain": "20%",
        "high": "16°",
        "low": "9°",
        "forecast.1.weekday": WEEKDAYS_SHORT[(index + 1) % 7],
        "forecast.1.temp": "15°",
        "forecast.1.rain": "10%",
        "forecast.1.condition": "Clear",
        "forecast.2.weekday": WEEKDAYS_SHORT[(index + 2) % 7],
        "forecast.2.temp": "13°",
        "forecast.2.rain": "40%",
        "forecast.2.condition": "Rain",
        "forecast.3.weekday": WEEKDAYS_SHORT[(index + 3) % 7],
        "forecast.3.temp": "12°",
        "forecast.3.rain": "30%",
        "forecast.3.condition": "Cloudy",
    }
    return values


def _escape(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def fill_overlay(html: str, values: dict[str, str]) -> str:
    text = html
    for key in sorted(values, key=len, reverse=True):
        text = text.replace(f"{{{{{key}}}}}", _escape(values[key]))
    return text


def sanitize_overlay(source: str) -> str:
    text = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", "", source, flags=re.I)
    text = re.sub(r"<script\b[^>]*>[\s\S]*$", "", text, flags=re.I)
    text = re.sub(r"</?(iframe|object|embed|link|meta)\b[^>]*>", "", text, flags=re.I)
    text = re.sub(r"\son\w+\s*=\s*(['\"]).*?\1", "", text, flags=re.I)
    text = re.sub(r"\son\w+\s*=\s*[^\s>]+", "", text, flags=re.I)
    text = re.sub(r"javascript:", "", text, flags=re.I)
    return re.sub(r"@import[^;]+;", "", text, flags=re.I)


def font_css(folder: Path) -> str:
    """Faces the Tiles overlay names. Copied beside the page so the screenshot can load them."""
    rules = []
    for name, source, family, weight, style, fmt in FONT_FILES:
        if not source.is_file():
            continue
        target = folder / name
        target.write_bytes(source.read_bytes())
        rules.append(
            f'@font-face {{ font-family: "{family}"; src: url("{name}") format("{fmt}"); font-weight: {weight}; font-style: {style}; }}'
        )
    return "\n".join(rules)


def _condition(code: int) -> str:
    if code == 0:
        return "Clear"
    if code == 1:
        return "Mainly clear"
    if code == 2:
        return "Partly cloudy"
    if code == 3:
        return "Overcast"
    if code <= 48:
        return "Fog"
    if code <= 57:
        return "Drizzle"
    if code <= 67:
        return "Rain"
    if code <= 77:
        return "Snow"
    if code <= 82:
        return "Showers"
    if code <= 86:
        return "Snow showers"
    return "Thunder"


def _degrees(value: float) -> str:
    rounded = int(value + 0.5) if value >= 0 else int(value - 0.5)
    return f"{rounded}°"


def apply_daily(values: dict[str, str], day: str, daily: dict) -> bool:
    """Replace the sample forecast with one Open-Meteo daily block. Same fields as the portal."""
    times = daily.get("time") if isinstance(daily.get("time"), list) else []
    try:
        index = times.index(day)
    except ValueError:
        return False
    date = datetime.strptime(day, "%Y-%m-%d")

    def at(key: str, offset: int) -> float | None:
        series = daily.get(key)
        slot = index + offset
        if not isinstance(series, list) or slot < 0 or slot >= len(series):
            return None
        value = series[slot]
        return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None

    def one(offset: int) -> dict[str, str]:
        temp = at("temperature_2m_max", offset)
        rain = at("precipitation_probability_max", offset)
        code = at("weather_code", offset)
        return {
            "temp": _degrees(temp) if temp is not None else "—",
            "rain": f"{int(rain + 0.5)}%" if rain is not None else "—",
            "condition": _condition(int(code)) if code is not None else "—",
        }

    shown = one(0)
    low = at("temperature_2m_min", 0)
    values["temp"] = shown["temp"]
    values["condition"] = shown["condition"]
    values["rain"] = shown["rain"]
    values["high"] = shown["temp"]
    values["low"] = _degrees(low) if low is not None else "—"
    for offset in (1, 2, 3):
        later = date + timedelta(days=offset)
        later_index = (later.weekday() + 1) % 7
        slot = one(offset)
        key = f"forecast.{offset}"
        values[f"{key}.weekday"] = WEEKDAYS_SHORT[later_index]
        values[f"{key}.temp"] = slot["temp"]
        values[f"{key}.rain"] = slot["rain"]
        values[f"{key}.condition"] = slot["condition"]
    return True


def browser_command(shot: Path, page: str) -> list[str]:
    """Screenshot the overlay page. The image ships the headless shell; a full Chromium install still works."""
    shell = shutil.which("chromium-headless-shell")
    if shell:
        return [
            shell,
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            "--window-size=1200,1600",
            f"--screenshot={shot}",
            page,
        ]
    return [
        "chromium",
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--window-size=1200,1600",
        f"--screenshot={shot}",
        page,
    ]


def paint_overlay(image: Image.Image, html: str, day: str, events: list[tuple[str, str]] | None = None, values: dict[str, str] | None = None) -> Image.Image:
    """Return the transformed frame with the overlay drawn on it."""
    clean = sanitize_overlay(fill_overlay(html, values if values is not None else overlay_values(day, events)))
    styles = "\n".join(re.findall(r"<style\b[^>]*>([\s\S]*?)</style>", clean, flags=re.I))
    body_match = re.search(r"<body\b[^>]*>([\s\S]*?)</body>", clean, flags=re.I)
    body = body_match.group(1) if body_match else re.sub(r"<style\b[^>]*>[\s\S]*?</style>", "", clean, flags=re.I)
    body = re.sub(r"</?(html|head|body)\b[^>]*>", "", body, flags=re.I)
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        photo = root / "photo.png"
        image.convert("RGB").save(photo)
        faces = font_css(root)
        page = root / "page.html"
        page.write_text(
            f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  {faces}
  html, body {{ margin: 0; width: 1200px; height: 1600px; overflow: hidden; background: #fff; }}
  .photo {{ position: absolute; inset: 0; width: 1200px; height: 1600px; object-fit: cover; }}
  .stage {{ position: absolute; inset: 0; }}
  {styles}
</style>
</head>
<body>
  <img class="photo" src="{photo.as_uri()}" alt="">
  <div class="stage">{body}</div>
</body>
</html>
""",
            encoding="utf-8",
        )
        shot = root / "shot.png"
        subprocess.run(
            browser_command(shot, page.as_uri()),
            check=True,
            timeout=40,
            capture_output=True,
        )
        painted = Image.open(shot).convert("RGB")
        if painted.size != PANEL:
            painted = painted.resize(PANEL, Image.Resampling.LANCZOS)
        return painted
