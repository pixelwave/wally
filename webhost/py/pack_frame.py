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


def paint_notes(image: Image.Image, lines: list[str]) -> None:
    font_path = Path(__file__).resolve().parents[1] / "fonts" / "DejaVuSans.ttf"
    font = ImageFont.truetype(font_path, 28) if font_path.is_file() else ImageFont.load_default()
    draw = ImageDraw.Draw(image, "RGBA")
    draw.rectangle((30, 1370, 1170, 1570), fill=(255, 255, 255, 178))
    y = 1420
    for line in lines[:4]:
        text = "".join(ch if 32 <= ord(ch) <= 126 else " " for ch in line)[:48]
        draw.text((60, y - 28), text, font=font, fill=(27, 36, 42, 255))
        y += 46


def main() -> None:
    if len(sys.argv) != 6:
        raise SystemExit("usage: pack_frame.py image.jpg style.json notes.json out.w6p out.jpg")
    image_path, style_path, notes_path, w6p_path, thumb_path = map(Path, sys.argv[1:])
    style = json.loads(style_path.read_text() or "{}")
    notes = json.loads(notes_path.read_text() or "{}")
    framed = frame_image(image_path, style, PANEL_W, PANEL_H)
    thumb = framed.resize((300, 400), Image.Resampling.LANCZOS)
    thumb.save(thumb_path, format="JPEG", quality=80)
    if notes.get("enabled", True):
        paint_notes(framed, [str(line) for line in notes.get("lines") or []])
    w6p_path.write_bytes(pack_framed(framed, style))


if __name__ == "__main__":
    main()
