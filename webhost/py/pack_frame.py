#!/usr/bin/env python3
"""Pack a frame with the same crop and dither as the lab portal."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

import epaper_convert as convert

PANEL_W = 1200
PANEL_H = 1600
COLORS = {
    "black": (0, 0, 0),
    "white": (255, 255, 255),
    "yellow": (255, 255, 0),
    "red": (255, 0, 0),
    "blue": (0, 0, 255),
    "green": (0, 255, 0),
}


def frame_image(raw_path: Path, style: dict | None, width: int, height: int) -> Image.Image:
    with Image.open(raw_path) as source:
        image = source.convert("RGB")
    style = style or {}
    rotation = int(style.get("rotation") or 0) % 360
    if rotation:
        image = image.rotate(-rotation, expand=True, resample=Image.Resampling.BICUBIC)
    if style.get("mirror") is True:
        image = ImageOps.mirror(image)
    scale = style.get("scale")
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


def pack_framed(framed: Image.Image, style: dict | None) -> bytes:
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


FONTS = Path(__file__).resolve().parents[1] / "fonts"
PLATE = (255, 255, 255, 178)
INK = (0, 0, 0, 255)
NIGHT_PLATE = (0, 0, 0, 178)
NIGHT_INK = (255, 255, 255, 255)


def _face(name: str, size: int) -> ImageFont.ImageFont:
    path = FONTS / name
    if path.is_file():
        return ImageFont.truetype(path, size)
    fallback = FONTS / "DejaVuSans.ttf"
    return ImageFont.truetype(fallback, size) if fallback.is_file() else ImageFont.load_default()


def _length(face: ImageFont.ImageFont, text: str, tracking: float = 0) -> float:
    if not text:
        return 0
    widths = [face.getlength(ch) for ch in text]
    return sum(widths) + tracking * (len(text) - 1)


def _tracked(draw: ImageDraw.ImageDraw, xy: tuple[float, float], text: str, face: ImageFont.ImageFont, fill: tuple[int, int, int, int], tracking: float) -> None:
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=face, fill=fill)
        x += face.getlength(ch) + tracking


def _icon(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], kind: str, fill: tuple[int, int, int, int]) -> None:
    x0, y0, x1, y1 = box
    w = max(1, x1 - x0)
    h = max(1, y1 - y0)
    stroke = max(2, w // 16)

    def cloud(dy: float) -> None:
        y = y0 + dy
        draw.ellipse((x0 + w * 0.02, y + h * 0.28, x0 + w * 0.62, y + h * 0.78), fill=fill)
        draw.ellipse((x0 + w * 0.28, y + h * 0.08, x0 + w * 0.98, y + h * 0.68), fill=fill)

    if kind == "clear":
        pad = int(min(w, h) * 0.16)
        draw.ellipse((x0 + pad, y0 + pad, x1 - pad, y1 - pad), outline=fill, width=stroke)
    elif kind == "partly":
        draw.ellipse((x0 + w * 0.38, y0 + h * 0.02, x1 - 2, y0 + h * 0.5), outline=fill, width=stroke)
        cloud(h * 0.22)
    elif kind == "fog":
        for step in (0.28, 0.48, 0.68):
            yy = y0 + int(h * step)
            draw.line((x0 + w * 0.12, yy, x1 - w * 0.12, yy), fill=fill, width=stroke)
    elif kind in ("rain", "drizzle", "showers"):
        cloud(0)
        for step in (0.28, 0.5, 0.72):
            xx = x0 + int(w * step)
            draw.line((xx, y0 + h * 0.74, xx - w * 0.08, y1 - 1), fill=fill, width=stroke)
    elif kind in ("snow", "snow showers"):
        cloud(0)
        for step in (0.3, 0.52, 0.74):
            xx = x0 + int(w * step)
            r = max(2, w // 14)
            yy = y0 + h * 0.78
            draw.ellipse((xx - r, yy, xx + r, yy + r * 2), fill=fill)
    elif kind == "thunder":
        cloud(0)
        draw.polygon([(x0 + w * 0.58, y0 + h * 0.58), (x0 + w * 0.36, y0 + h * 0.8), (x0 + w * 0.5, y0 + h * 0.8), (x0 + w * 0.32, y1 - 1), (x0 + w * 0.64, y0 + h * 0.72), (x0 + w * 0.5, y0 + h * 0.72)], fill=fill)
    else:
        cloud(h * 0.08)


def _kind(condition: str) -> str:
    name = condition.lower()
    if "thunder" in name:
        return "thunder"
    if "snow shower" in name:
        return "snow showers"
    if "snow" in name:
        return "snow"
    if "shower" in name:
        return "showers"
    if "drizzle" in name:
        return "drizzle"
    if "rain" in name:
        return "rain"
    if "fog" in name:
        return "fog"
    if "overcast" in name or "cloud" in name:
        return "cloud"
    if "partly" in name or "mainly" in name:
        return "partly"
    return "clear"


def _plate(layer: Image.Image, box: tuple[int, int, int, int], fill: tuple[int, int, int, int]) -> ImageDraw.ImageDraw:
    draw = ImageDraw.Draw(layer, "RGBA")
    draw.rectangle(box, fill=fill)
    return draw


def paint_tiles(image: Image.Image, notes: dict) -> None:
    night = notes.get("night") is True
    plate = NIGHT_PLATE if night else PLATE
    ink = NIGHT_INK if night else INK
    sans = _face("DejaVuSans-Bold.ttf", 20)
    sans_body = _face("DejaVuSans.ttf", 26)
    sans_title = _face("DejaVuSans-Bold.ttf", 26)
    roman_day = _face("DejaVuSerif.ttf", 100)
    roman_month = _face("DejaVuSerif.ttf", 24)
    roman_temp = _face("DejaVuSerif.ttf", 70)
    label = _face("DejaVuSans-Bold.ttf", 16)
    small = _face("DejaVuSerif.ttf", 40)
    tracking = 4
    weekday = str(notes.get("weekday") or "").upper()
    day = str(notes.get("day") or "")
    month = f"{notes.get('month') or ''} {notes.get('year') or ''}".strip()
    city = str(notes.get("city") or "").upper()
    high = str(notes.get("high") or "—")
    rain = str(notes.get("rain") or "—")
    events = [item for item in (notes.get("events") or []) if isinstance(item, (list, tuple)) and len(item) >= 2 and str(item[1]).strip()]
    forecast = [item for item in (notes.get("forecast") or []) if isinstance(item, dict)][:3]
    day_w = 36 + max(_length(sans, weekday, tracking), roman_day.getlength(day), roman_month.getlength(month))
    weather_inner = max(_length(sans, city, tracking), 77 + 8 + roman_temp.getlength(high), 28 + 6 + sans.getlength(rain))
    weather_w = 32 + weather_inner
    row_left, row_top, row_right, row_bottom = 30, 1370, 1170, 1570
    gap = 15
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    if events:
        cal_left = row_left + int(day_w) + gap + int(weather_w) + gap
        boxes = [
            (row_left, row_top, row_left + int(day_w), row_bottom),
            (row_left + int(day_w) + gap, row_top, row_left + int(day_w) + gap + int(weather_w), row_bottom),
            (cal_left, row_top, row_right, row_bottom),
        ]
    else:
        boxes = [
            (row_left, row_top, row_left + int(day_w), row_bottom),
            (row_left + int(day_w) + gap, row_top, row_right, row_bottom),
        ]
    for box in boxes:
        _plate(layer, box, plate)
    draw = ImageDraw.Draw(layer, "RGBA")
    day_box = boxes[0]
    inner_top = day_box[1] + 20
    inner_h = 164
    gap_y = max(0, (inner_h - (24 + 82 + 33)) / 2)
    _tracked(draw, (day_box[0] + 18, inner_top), weekday, sans, ink, tracking)
    num_w = roman_day.getlength(day)
    draw.text((day_box[0] + (day_box[2] - day_box[0] - num_w) / 2, inner_top + 24 + gap_y - 8), day, font=roman_day, fill=ink)
    month_w = roman_month.getlength(month)
    draw.text((day_box[0] + (day_box[2] - day_box[0] - month_w) / 2, day_box[3] - 16 - 33), month, font=roman_month, fill=ink)
    weather = boxes[1]
    if events:
        _paint_now(draw, weather, city, high, rain, str(notes.get("condition") or ""), ink, sans, roman_temp, tracking)
        _paint_calendar(draw, boxes[2], events, ink, sans_body, sans_title)
    else:
        _paint_cast(draw, weather, notes, forecast, ink, sans, roman_temp, label, small, tracking)
    image.alpha_composite(layer)


def _paint_now(draw, box, city, high, rain, condition, ink, sans, roman_temp, tracking) -> None:
    left, top, right, _bottom = box
    _tracked(draw, (left + (right - left - _length(sans, city, tracking)) / 2, top + 20), city, sans, ink, tracking)
    temp_w = roman_temp.getlength(high)
    group = 70 + 8 + temp_w
    icon_left = left + (right - left - group) / 2
    icon = (int(icon_left), top + 52, int(icon_left + 70), top + 122)
    _icon(draw, icon, _kind(condition), ink)
    draw.text((icon[2] + 8, top + 62), high, font=roman_temp, fill=ink)
    rain_w = sans.getlength(rain)
    drop_w = 22
    wet = drop_w + 6 + rain_w
    drop_left = left + (right - left - wet) / 2
    drop = (int(drop_left), top + 158, int(drop_left + drop_w), top + 184)
    cx = (drop[0] + drop[2]) / 2
    draw.polygon([(cx, drop[1]), (drop[2], drop[1] + 10), (cx, drop[3]), (drop[0], drop[1] + 10)], fill=ink)
    draw.ellipse((drop[0], drop[1] + 8, drop[2], drop[3]), fill=ink)
    draw.text((drop[2] + 6, top + 160), rain, font=sans, fill=ink)


def _paint_calendar(draw, box, events, ink, body, title) -> None:
    left, top, right, bottom = box
    mid = (top + bottom) / 2
    mark = (left + 48, int(mid - 48), left + 144, int(mid + 48))
    draw.rounded_rectangle(mark, radius=8, outline=ink, width=4)
    draw.line((mark[0] + 8, mark[1] + 28, mark[2] - 8, mark[1] + 28), fill=ink, width=4)
    draw.line((mark[0] + 24, mark[1] + 10, mark[0] + 24, mark[1] + 22), fill=ink, width=4)
    draw.line((mark[2] - 24, mark[1] + 10, mark[2] - 24, mark[1] + 22), fill=ink, width=4)
    rule_x = mark[2] + 28
    draw.line((rule_x, mid - 30, rule_x, mid + 30), fill=ink, width=2)
    rows = events[:3]
    column_h = 55 * (3 if len(rows) == 3 else len(rows))
    y = mid - (165 / 2 if len(rows) < 3 else column_h / 2)
    if len(rows) < 3:
        y = mid - (55 * len(rows)) / 2
    time_x = rule_x + 2 + 34
    time_w = max((body.getlength(str(item[0])) for item in rows), default=0)
    title_x = time_x + time_w + 8
    for index, item in enumerate(rows):
        yy = y + index * 55 + 12
        draw.text((time_x, yy), str(item[0]), font=body, fill=ink)
        label = str(item[1])
        while label and title.getlength(label) > right - 24 - title_x:
            label = label[:-1]
        draw.text((title_x, yy), label, font=title, fill=ink)


def _paint_cast(draw, box, notes, forecast, ink, sans, roman_temp, label, small, tracking) -> None:
    left, top, right, bottom = box
    now_w = 250
    _paint_now(draw, (left, top, left + now_w, bottom), str(notes.get("city") or "").upper(), str(notes.get("high") or "—"), str(notes.get("rain") or "—"), str(notes.get("condition") or ""), ink, sans, roman_temp, tracking)
    rule_x = left + now_w
    draw.line((rule_x, top + 24, rule_x, bottom - 24), fill=ink, width=2)
    span = right - (rule_x + 2)
    col_w = span / 3 if forecast else span
    for index, item in enumerate(forecast):
        x = rule_x + 2 + index * col_w
        name = str(item.get("weekday") or "").upper()
        _tracked(draw, (x + (col_w - _length(label, name, 2)) / 2, top + 20), name, label, ink, 2)
        icon = (int(x + col_w / 2 - 40), top + 58, int(x + col_w / 2 + 8), top + 106)
        _icon(draw, icon, _kind(str(item.get("condition") or "")), ink)
        temp = str(item.get("temp") or "—")
        draw.text((icon[2] + 4, top + 64), temp, font=small, fill=ink)
        rain = str(item.get("rain") or "—")
        draw.text((x + (col_w - sans.getlength(rain)) / 2, bottom - 42), rain, font=sans, fill=ink)


def paint_overlay(image: Image.Image, notes: dict) -> None:
    if notes.get("enabled") is False:
        return
    template = str(notes.get("template") or "")
    if template == "tiles" or (not template and "weekday" in notes):
        base = image.convert("RGBA")
        paint_tiles(base, notes)
        image.paste(base.convert("RGB"))
        return
    lines = [str(line) for line in notes.get("lines") or []]
    if not lines:
        return
    base = image.convert("RGBA")
    draw = ImageDraw.Draw(base, "RGBA")
    draw.rectangle((30, 1370, 1170, 1570), fill=PLATE)
    face = _face("DejaVuSans.ttf", 28)
    y = 1392
    for line in lines[:4]:
        draw.text((60, y), line, font=face, fill=INK)
        y += 46
    image.paste(base.convert("RGB"))


def main() -> None:
    if len(sys.argv) != 6:
        raise SystemExit("usage: pack_frame.py image.jpg style.json notes.json out.w6p out.jpg")
    image_path, style_path, notes_path, w6p_path, thumb_path = map(Path, sys.argv[1:])
    style = json.loads(style_path.read_text() or "{}")
    notes = json.loads(notes_path.read_text() or "{}")
    framed = frame_image(image_path, style, PANEL_W, PANEL_H)
    thumb = framed.resize((300, 400), Image.Resampling.LANCZOS)
    thumb.save(thumb_path, format="JPEG", quality=80)
    if notes.get("enabled", True) is not False:
        paint_overlay(framed, notes)
    w6p_path.write_bytes(pack_framed(framed, style))


if __name__ == "__main__":
    main()
