export const PILL_KEY = "wally-images-pill";

export type Pill = { alpha: number; blur: number; saturation: number; icon: number; iconHover: number };

export const PILL_FACTORY: Pill = { alpha: 70, blur: 15, saturation: 100, icon: 50, iconHover: 100 };

const PILL_FIELDS = ["alpha", "blur", "saturation", "icon", "iconHover"] as const;

export function samePill(a: Pill, b: Pill) {
  return PILL_FIELDS.every((key) => a[key] === b[key]);
}

export function parsePill(value: unknown): Pill | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const pill = { ...PILL_FACTORY };
  for (const key of PILL_FIELDS) {
    const number = record[key];
    if (typeof number !== "number" || !Number.isFinite(number)) return null;
    pill[key] = number;
  }
  return pill;
}

export function loadPill(): Pill {
  return readLocalPill() ?? PILL_FACTORY;
}

export function pillVars(pill: Pill) {
  return {
    ["--pill-alpha" as string]: pill.alpha / 100,
    ["--pill-blur" as string]: `${pill.blur}px`,
    ["--pill-sat" as string]: pill.saturation / 100,
    ["--icon-alpha" as string]: pill.icon / 100,
    ["--icon-hover" as string]: pill.iconHover / 100,
  };
}

function readLocalPill(): Pill | null {
  try {
    const raw = localStorage.getItem(PILL_KEY);
    if (!raw) return null;
    return parsePill(JSON.parse(raw));
  } catch {
    return null;
  }
}

function remember(pill: Pill) {
  try {
    localStorage.setItem(PILL_KEY, JSON.stringify(pill));
  } catch {
    // A private window can block storage. The server file still holds the pill.
  }
}

async function fetchPill(): Promise<{ pill: Pill; stored: boolean } | null> {
  try {
    const response = await fetch("/pill.json", { cache: "no-store" });
    if (!response.ok) return null;
    const pill = parsePill(await response.json());
    if (!pill) return null;
    return { pill, stored: response.headers.get("X-Wally-Stored") === "1" };
  } catch {
    return null;
  }
}

export async function putPill(pill: Pill) {
  const response = await fetch("/pill.json", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: `${JSON.stringify(pill)}\n`,
  });
  if (!response.ok) throw new Error("Could not save the pill");
}

let pending: Promise<Pill> | null = null;

// The file is the shared look. A browser copy is published only when the
// server has no saved pill yet, which is how the lab value reaches the container.
export function syncPill(): Promise<Pill> {
  if (!pending) {
    pending = resolvePill().finally(() => {
      pending = null;
    });
  }
  return pending;
}

async function resolvePill(): Promise<Pill> {
  const local = readLocalPill();
  const remote = await fetchPill();
  if (remote?.stored) {
    remember(remote.pill);
    return remote.pill;
  }
  if (local && !samePill(local, PILL_FACTORY)) {
    try {
      await putPill(local);
    } catch {
      // Keep the browser copy when the file cannot be written yet.
    }
    return local;
  }
  return remote?.pill ?? local ?? PILL_FACTORY;
}
