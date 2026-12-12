"""Convert a photo into the Seeed EE02 13.3\" Spectra 6 framebuffer.

The panel is 1200×1600, portrait, rotation 0. The file the frame downloads
is the T133A01 sprite buffer, zlib-compressed. The ESP32 inflates it on the
heap and copies it into the display buffer. It does not resize, dither, or
snap colors.

The dither matches the conversion portal. It chooses each ink by the Spectra 6
perceived color, then stores the sprite index the panel already maps to that
ink. The ESP32 does not resize or dither again.
"""

from __future__ import annotations

import struct
import zlib
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
PANEL_WIDTH = 1200
PANEL_HEIGHT = 1600
PACKED_BYTES = PANEL_WIDTH * PANEL_HEIGHT // 2
HEADER = struct.Struct("<4sHHIB3s")
MAGIC = b"W6P1"
CODEC_ZLIB = 1

# Order is the order stored in the dither palette. Sprite nibbles match
# EPaperT133A01::color_to_index, even x in the high nibble.
INKS = ("black", "white", "yellow", "red", "blue", "green")
SPRITE = {
    "black": 0x0F,
    "white": 0x00,
    "yellow": 0x0B,
    "red": 0x06,
    "blue": 0x0D,
    "green": 0x02,
}
# Command colors color_to_index understands. The packed file stores sprite
# indexes, not these bytes. Previews that show "what we send" use them.
COMMAND = {
    "black": (0, 0, 0),
    "white": (255, 255, 255),
    "yellow": (255, 255, 0),
    "red": (255, 0, 0),
    "blue": (0, 0, 255),
    "green": (0, 255, 0),
}
# Pigment colors from the conversion portal. The dither measures against these.
# The packed file still stores sprite indexes, not these bytes.
PERCEIVED = {
    "black": (2, 2, 2),
    "white": (190, 200, 200),
    "yellow": (205, 202, 0),
    "red": (135, 19, 0),
    "blue": (5, 64, 158),
    "green": (39, 102, 60),
}
# Screen-sized preview. Same aspect as 1200×1600. Send still builds the full panel.
PREVIEW_WIDTH = 480
PREVIEW_HEIGHT = 640

# Tone recipes match the conversion portal. Balanced, soft, and grayscale
# compress luminance into the perceived black and white of the panel.
PRESETS = {
    "balanced": {
        "exposure": 1.0,
        "saturation": 1.0,
        "toneMode": "contrast",
        "contrast": 1.0,
        "strength": 0.9,
        "shadowBoost": 0.0,
        "highlightCompress": 1.5,
        "midpoint": 0.5,
        "colorMethod": "rgb",
        "dither": "floyd-steinberg",
        "compressDynamicRange": True,
    },
    "dynamic": {
        "exposure": 1.0,
        "saturation": 1.3,
        "toneMode": "scurve",
        "contrast": 1.0,
        "strength": 0.9,
        "shadowBoost": 0.0,
        "highlightCompress": 1.5,
        "midpoint": 0.5,
        "colorMethod": "rgb",
        "dither": "floyd-steinberg",
        "compressDynamicRange": False,
    },
    "vivid": {
        "exposure": 1.1,
        "saturation": 1.6,
        "toneMode": "scurve",
        "contrast": 1.0,
        "strength": 0.7,
        "shadowBoost": 0.1,
        "highlightCompress": 1.3,
        "midpoint": 0.5,
        "colorMethod": "rgb",
        "dither": "floyd-steinberg",
        "compressDynamicRange": False,
    },
    "soft": {
        "exposure": 1.0,
        "saturation": 1.1,
        "toneMode": "contrast",
        "contrast": 0.9,
        "strength": 0.9,
        "shadowBoost": 0.0,
        "highlightCompress": 1.5,
        "midpoint": 0.5,
        "colorMethod": "rgb",
        "dither": "stucki",
        "compressDynamicRange": True,
    },
    "grayscale": {
        "exposure": 1.0,
        "saturation": 0.0,
        "toneMode": "contrast",
        "contrast": 1.1,
        "strength": 0.9,
        "shadowBoost": 0.0,
        "highlightCompress": 1.5,
        "midpoint": 0.5,
        "colorMethod": "lab",
        "dither": "floyd-steinberg",
        "compressDynamicRange": True,
    },
}

DITHERS = {
    "floyd-steinberg": 0,
    "stucki": 1,
    "burkes": 2,
    "sierra": 3,
    "nearest": 4,
}

_dither = None


def load_dither():
    global _dither
    if _dither is not None:
        return _dither
    source = ROOT / "epaper_dither.c"
    binary = ROOT / "_epaper_dither.so"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        import sysconfig
        include = sysconfig.get_path("include")
        subprocess.check_call(
            ["gcc", "-shared", "-fPIC", "-O3", f"-I{include}", "-o", str(binary), str(source), "-lm"],
        )
    import importlib.util

    spec = importlib.util.spec_from_file_location("_epaper_dither", binary)
    module = importlib.util.module_from_spec(spec)
    sys.modules["_epaper_dither"] = module
    spec.loader.exec_module(module)
    _dither = module
    return module


def color_to_index(r: int, g: int, b: int) -> int:
    """The threshold snap in EPaperT133A01::color_to_index."""
    hi = max(r, g, b)
    lo = min(r, g, b)
    if hi - lo < 50:
        return SPRITE["white"] if (r + g + b) > 382 else SPRITE["black"]
    r_on = r > 128
    g_on = g > 128
    b_on = b > 128
    if r_on and g_on and not b_on:
        return SPRITE["yellow"]
    if r_on and not g_on and not b_on:
        return SPRITE["red"]
    if not r_on and g_on and not b_on:
        return SPRITE["green"]
    if not r_on and not g_on and b_on:
        return SPRITE["blue"]
    if not r_on and g_on and b_on:
        return SPRITE["green"]
    if r_on and not g_on:
        return SPRITE["red"]
    if r_on:
        return SPRITE["white"]
    return SPRITE["black"]


def sprite_name(index: int) -> str:
    for name, value in SPRITE.items():
        if value == index:
            return name
    return "white"


def parse_rgb(value) -> tuple[int, int, int]:
    if isinstance(value, str):
        text = value.strip().lstrip("#")
        if len(text) != 6:
            raise ValueError("color needs 6 hex digits")
        return tuple(int(text[i : i + 2], 16) for i in (0, 2, 4))
    if isinstance(value, (list, tuple)) and len(value) == 3:
        return tuple(max(0, min(255, int(channel))) for channel in value)
    raise ValueError("color must be #rrggbb or [r, g, b]")


def command_palette() -> dict[str, tuple[int, int, int]]:
    return dict(COMMAND)


def spectra_palette() -> dict[str, tuple[int, int, int]]:
    return dict(PERCEIVED)


@dataclass
class Settings:
    scale: str = "fit"
    zoom: float = 1.0
    pan_x: float = 0.0
    pan_y: float = 0.0
    background: str = "white"
    exposure: float = 1.0
    saturation: float = 1.0
    tone_mode: str = "contrast"
    contrast: float = 1.0
    strength: float = 0.9
    shadow_boost: float = 0.0
    highlight_compress: float = 1.5
    midpoint: float = 0.5
    color_method: str = "rgb"
    dither: str = "floyd-steinberg"
    rotation: int = 0
    mirror: bool = False
    compress_dynamic_range: bool = True
    skip_dither: bool = False
    perceived: dict | None = None

    @classmethod
    def from_dict(cls, raw: dict | None) -> "Settings":
        raw = dict(raw or {})
        preset_name = raw.get("preset") or "balanced"
        base = dict(PRESETS.get(preset_name, PRESETS["balanced"]))
        for key in (
            "exposure",
            "saturation",
            "contrast",
            "strength",
            "shadowBoost",
            "highlightCompress",
            "midpoint",
            "toneMode",
            "colorMethod",
            "dither",
            "compressDynamicRange",
        ):
            if key in raw and raw[key] is not None:
                base[key] = raw[key]
        scale = raw.get("scale") or "fit"
        if scale not in ("fit", "cover", "custom"):
            scale = "fit"
        background = raw.get("background") or "white"
        if background not in SPRITE:
            background = "white"
        dither = base["dither"]
        if dither not in DITHERS:
            dither = "floyd-steinberg"
        tone = base["toneMode"]
        if tone not in ("contrast", "scurve"):
            tone = "contrast"
        method = base["colorMethod"]
        if method not in ("rgb", "lab"):
            method = "rgb"
        return cls(
            scale=scale,
            zoom=_clamp(raw.get("zoom", 1.0), 0.2, 8.0),
            pan_x=float(raw.get("panX", 0) or 0),
            pan_y=float(raw.get("panY", 0) or 0),
            background=background,
            exposure=_clamp(base["exposure"], 0.5, 2.0),
            saturation=_clamp(base["saturation"], 0.0, 2.0),
            tone_mode=tone,
            contrast=_clamp(base["contrast"], 0.5, 2.0),
            strength=_clamp(base["strength"], 0.0, 1.0),
            shadow_boost=_clamp(base["shadowBoost"], 0.0, 1.0),
            highlight_compress=_clamp(base["highlightCompress"], 0.5, 5.0),
            midpoint=_clamp(base["midpoint"], 0.3, 0.7),
            color_method=method,
            dither=dither,
            rotation=_quarter_turn(raw.get("rotation")),
            mirror=bool(raw.get("mirror")),
            compress_dynamic_range=bool(base.get("compressDynamicRange")),
            skip_dither=bool(raw.get("skipDither")),
            perceived=spectra_palette(),
        )


def _quarter_turn(value) -> int:
    try:
        degrees = int(value or 0) % 360
    except (TypeError, ValueError):
        return 0
    return degrees if degrees in (0, 90, 180, 270) else 0


def _clamp(value, lo, hi) -> float:
    return max(lo, min(hi, float(value)))


def open_image(data: bytes) -> Image.Image:
    image = Image.open(__import__("io").BytesIO(data))
    image = ImageOps.exif_transpose(image)
    return image.convert("RGB")


def orient_image(image: Image.Image, settings: Settings) -> Image.Image:
    """Mirror, then rotate clockwise in quarter turns. EXIF was already applied."""
    if settings.mirror:
        image = ImageOps.mirror(image)
    if settings.rotation:
        image = image.rotate(-settings.rotation, expand=True)
    return image


def fit_panel(image: Image.Image, settings: Settings, width: int, height: int) -> Image.Image:
    """Scale without stretching. Fit letterboxes. Cover center-crops. Custom zooms from fit."""
    image = orient_image(image, settings)
    background = COMMAND[settings.background]
    src_w, src_h = image.size
    if src_w < 1 or src_h < 1:
        raise ValueError("empty image")
    if settings.scale == "cover":
        scale = max(width / src_w, height / src_h)
        scaled_w = max(1, round(src_w * scale))
        scaled_h = max(1, round(src_h * scale))
        scaled = image.resize((scaled_w, scaled_h), Image.Resampling.LANCZOS)
        left = max(0, (scaled_w - width) // 2)
        top = max(0, (scaled_h - height) // 2)
        return scaled.crop((left, top, left + width, top + height))
    if settings.scale == "custom":
        # zoom is source pixels to output pixels. pan is the image's top-left.
        zoom = settings.zoom if settings.zoom > 0 else min(width / src_w, height / src_h)
        scaled_w = max(1, round(src_w * zoom))
        scaled_h = max(1, round(src_h * zoom))
        scaled = image.resize((scaled_w, scaled_h), Image.Resampling.LANCZOS)
        canvas = Image.new("RGB", (width, height), background)
        canvas.paste(scaled, (round(settings.pan_x), round(settings.pan_y)))
        return canvas
    fit_scale = min(width / src_w, height / src_h)
    scaled_w = max(1, round(src_w * fit_scale))
    scaled_h = max(1, round(src_h * fit_scale))
    scaled = image.resize((scaled_w, scaled_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (width, height), background)
    canvas.paste(scaled, ((width - scaled_w) // 2, (height - scaled_h) // 2))
    return canvas


def _perceived_bytes(palette: dict[str, tuple[int, int, int]]) -> bytes:
    raw = bytearray()
    for name in INKS:
        raw.extend(palette[name])
    return bytes(raw)


def _sprite_bytes() -> bytes:
    return bytes(SPRITE[name] for name in INKS)


def dither_indexes(image: Image.Image, settings: Settings) -> bytes:
    binary = ROOT / "wally-dither"
    source = ROOT / "wally_dither.c"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        subprocess.check_call(["gcc", "-O3", "-o", str(binary), str(source), "-lm"])
    rgb = image.convert("RGB").tobytes()
    algorithm = 4 if settings.skip_dither else DITHERS[settings.dither]
    palette = _perceived_bytes(settings.perceived)
    proc = subprocess.run(
        [
            str(binary),
            str(image.width),
            str(image.height),
            str(settings.exposure),
            str(settings.saturation),
            str(settings.contrast),
            str(settings.strength),
            str(settings.shadow_boost),
            str(settings.highlight_compress),
            str(settings.midpoint),
            "1" if settings.tone_mode == "scurve" else "0",
            "1" if settings.color_method == "lab" else "0",
            str(algorithm),
            "1" if settings.compress_dynamic_range else "0",
            *[str(channel) for channel in palette],
        ],
        input=rgb,
        capture_output=True,
        check=True,
    )
    indexes = proc.stdout
    if len(indexes) != image.width * image.height:
        raise RuntimeError(proc.stderr.decode() or "dither size")
    return indexes


def snap_indexes(image: Image.Image) -> bytes:
    raw = image.convert("RGB").tobytes()
    out = bytearray(image.width * image.height)
    for i in range(0, len(raw), 3):
        out[i // 3] = color_to_index(raw[i], raw[i + 1], raw[i + 2])
    return bytes(out)


def indexes_to_image(indexes: bytes, width: int, height: int, palette: dict[str, tuple[int, int, int]]) -> Image.Image:
    raw = bytearray(width * height * 3)
    for i, index in enumerate(indexes):
        color = palette[sprite_name(index)]
        raw[i * 3 : i * 3 + 3] = bytes(color)
    return Image.frombytes("RGB", (width, height), bytes(raw))


def pack_indexes(indexes: bytes, width: int, height: int) -> bytes:
    if len(indexes) != width * height or width % 2:
        raise ValueError("index buffer")
    packed = bytearray(width * height // 2)
    for i in range(0, len(indexes), 2):
        packed[i // 2] = ((indexes[i] & 0x0F) << 4) | (indexes[i + 1] & 0x0F)
    return bytes(packed)


def build_w6p(indexes: bytes, width: int = PANEL_WIDTH, height: int = PANEL_HEIGHT) -> bytes:
    if width != PANEL_WIDTH or height != PANEL_HEIGHT:
        raise ValueError("the frame file is 1200x1600")
    packed = pack_indexes(indexes, width, height)
    if len(packed) != PACKED_BYTES:
        raise ValueError("packed size")
    payload = zlib.compress(packed, level=9)
    header = HEADER.pack(MAGIC, width, height, PACKED_BYTES, CODEC_ZLIB, b"\0\0\0")
    return header + payload


def parse_w6p(blob: bytes) -> bytes:
    if len(blob) < HEADER.size:
        raise ValueError("short header")
    magic, width, height, unpacked, codec, _reserved = HEADER.unpack_from(blob)
    if magic != MAGIC or codec != CODEC_ZLIB:
        raise ValueError("not a W6P1 frame file")
    if width != PANEL_WIDTH or height != PANEL_HEIGHT or unpacked != PACKED_BYTES:
        raise ValueError("frame file is not 1200x1600")
    packed = zlib.decompress(blob[HEADER.size :])
    if len(packed) != PACKED_BYTES:
        raise ValueError("inflated size")
    return packed


@dataclass
class Converted:
    indexes: bytes
    snap: bytes
    width: int
    height: int
    perceived: dict
    fitted: Image.Image


def convert(image: Image.Image, settings: Settings, width: int = PANEL_WIDTH, height: int = PANEL_HEIGHT) -> Converted:
    fitted = fit_panel(image, settings, width, height)
    return Converted(
        indexes=dither_indexes(fitted, settings),
        snap=snap_indexes(fitted),
        width=width,
        height=height,
        perceived=settings.perceived,
        fitted=fitted,
    )


def image_jpeg(image: Image.Image) -> bytes:
    from io import BytesIO

    buffer = BytesIO()
    image.convert("RGB").save(buffer, format="JPEG", quality=90)
    return buffer.getvalue()


def preview_png(indexes: bytes, width: int, height: int, palette: dict) -> bytes:
    from io import BytesIO

    buffer = BytesIO()
    indexes_to_image(indexes, width, height, palette).save(buffer, format="PNG")
    return buffer.getvalue()


def swatch_w6p(ink: str, perceived: dict | None = None) -> bytes:
    if ink not in SPRITE:
        raise ValueError("unknown ink")
    index = SPRITE[ink]
    indexes = bytes([index]) * (PANEL_WIDTH * PANEL_HEIGHT)
    return build_w6p(indexes)


def sample_center(image: Image.Image) -> tuple[int, int, int]:
    image = image.convert("RGB")
    width, height = image.size
    side_w = max(1, width // 10)
    side_h = max(1, height // 10)
    left = (width - side_w) // 2
    top = (height - side_h) // 2
    crop = image.crop((left, top, left + side_w, top + side_h))
    pixels = list(crop.getdata())
    pixels.sort(key=lambda rgb: rgb[0] + rgb[1] + rgb[2])
    return pixels[len(pixels) // 2]
