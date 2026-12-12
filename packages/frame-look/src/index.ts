export type GlassSettings = { enabled: boolean; strength: number; angle: number; shift: number };
export type SegmentSettings = { top: number; right: number; bottom: number; left: number };
export type CastSettings = { x: number; y: number; blur: number; strength: number; color: string };
export type FrameSettings = { color: string; grain: boolean };

export type FrameLook = {
  frame: FrameSettings;
  glass: GlassSettings;
  segments: SegmentSettings;
  cast: CastSettings;
};

export const LOOK_URL = "/frame.json";

const FRAME_KEY = "wally-preview-frame-default";
const GLASS_KEY = "wally-preview-glass-default";
const SEGMENT_KEY = "wally-preview-segment-default";
const CAST_KEY = "wally-preview-cast-default";

export const FRAME_FACTORY: FrameSettings = { color: "#826b59", grain: true };
export const GLASS_FACTORY: GlassSettings = { enabled: true, strength: 50, angle: 345, shift: 63 };
export const SEGMENT_FACTORY: SegmentSettings = { top: -10, right: 7, bottom: 14, left: 0 };
export const CAST_FACTORY: CastSettings = { x: 18, y: 20, blur: 40, strength: 45, color: "#46301c" };

function readLocal(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function localLook(): FrameLook | null {
  if (![FRAME_KEY, GLASS_KEY, SEGMENT_KEY, CAST_KEY].some((key) => localStorage.getItem(key))) return null;
  return {
    frame: loadFrame(readLocal(FRAME_KEY)),
    glass: loadGlass(readLocal(GLASS_KEY)),
    segments: loadSegments(readLocal(SEGMENT_KEY)),
    cast: loadCast(readLocal(CAST_KEY)),
  };
}

function clearLocal() {
  for (const key of [FRAME_KEY, GLASS_KEY, SEGMENT_KEY, CAST_KEY]) localStorage.removeItem(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function loadFrame(value: unknown): FrameSettings {
  if (!isRecord(value) || typeof value.color !== "string") return FRAME_FACTORY;
  return { color: value.color, grain: value.grain !== false };
}

function loadGlass(value: unknown): GlassSettings {
  if (!isRecord(value) || typeof value.strength !== "number" || typeof value.angle !== "number" || typeof value.shift !== "number") {
    return GLASS_FACTORY;
  }
  return {
    enabled: value.enabled !== false,
    strength: value.strength,
    angle: value.angle,
    shift: value.shift,
  };
}

function loadSegments(value: unknown): SegmentSettings {
  if (!isRecord(value)) return SEGMENT_FACTORY;
  const sides = ["top", "right", "bottom", "left"] as const;
  if (!sides.every((side) => typeof value[side] === "number")) return SEGMENT_FACTORY;
  return { top: value.top as number, right: value.right as number, bottom: value.bottom as number, left: value.left as number };
}

function loadCast(value: unknown): CastSettings {
  if (
    !isRecord(value) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    typeof value.blur !== "number" ||
    typeof value.strength !== "number" ||
    typeof value.color !== "string"
  ) {
    return CAST_FACTORY;
  }
  return { x: value.x, y: value.y, blur: value.blur, strength: value.strength, color: value.color };
}

export function factoryLook(): FrameLook {
  return {
    frame: FRAME_FACTORY,
    glass: GLASS_FACTORY,
    segments: SEGMENT_FACTORY,
    cast: CAST_FACTORY,
  };
}

export function parseLook(value: unknown): FrameLook {
  const record = isRecord(value) ? value : {};
  return {
    frame: loadFrame(record.frame),
    glass: loadGlass(record.glass),
    segments: loadSegments(record.segments),
    cast: loadCast(record.cast),
  };
}

export async function loadLook(): Promise<FrameLook> {
  try {
    const response = await fetch(LOOK_URL, { cache: "no-store" });
    if (response.ok) {
      const look = parseLook(await response.json());
      clearLocal();
      return look;
    }
  } catch {
    // The file is unavailable. Fall through to a leftover browser copy.
  }
  const stored = localLook();
  if (!stored) return factoryLook();
  try {
    await saveLook(stored);
    clearLocal();
  } catch {
    // Keep the browser copy when the file cannot be written yet.
  }
  return stored;
}

export async function saveLook(look: FrameLook): Promise<void> {
  const response = await fetch(LOOK_URL, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: `${JSON.stringify(look, null, 2)}\n`,
  });
  if (!response.ok) throw new Error("Could not save the frame look");
}

export function tone(value: number) {
  const amount = Math.min(0.72, Math.abs(value) / 100);
  return value < 0 ? `rgb(255 255 255 / ${amount})` : `rgb(0 0 0 / ${amount})`;
}

export function castShadow(cast: CastSettings) {
  const alpha = Math.round((Math.min(100, Math.max(0, cast.strength)) / 100) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${cast.x}px ${cast.y}px ${cast.blur}px ${cast.color}${alpha}`;
}
