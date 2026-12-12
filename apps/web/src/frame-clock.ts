export function clockOf(value: unknown) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "01:00";
}

export function pullTimeOf(value: unknown) {
  const hour = Number(clockOf(value).slice(0, 2));
  if (hour < 1 || hour > 12) return "01:00";
  return `${String(hour).padStart(2, "0")}:00`;
}

export function hoursOf(value: unknown) {
  const hours = typeof value === "number" ? value : Number(value);
  return Number.isInteger(hours) && hours >= 1 && hours <= 24 ? hours : 24;
}

export function safeZone(timeZone: string) {
  try {
    Intl.DateTimeFormat("en-GB", { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return "";
  }
}

function zonedParts(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  let utc = Date.UTC(year, month - 1, day, hour, minute);
  for (let pass = 0; pass < 3; pass += 1) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const asUtc = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(map.hour), Number(map.minute), Number(map.second));
    utc = Date.UTC(year, month - 1, day, hour, minute) - (asUtc - utc);
  }
  return new Date(utc);
}

export function schedule(now: Date, updateTime: string, intervalHours: number, zoneName: string) {
  const zone = safeZone(zoneName);
  if (!zone) return null;
  const [hour, minute] = clockOf(updateTime).split(":").map(Number);
  const today = zonedParts(now, zone);
  const anchor = (dayOffset: number) => zonedTime(today.year, today.month, today.day + dayOffset, hour || 0, minute || 0, zone);
  const start = anchor(0);
  const nextStart = anchor(1);
  const previous = anchor(-1);
  const step = hoursOf(intervalHours) * 60 * 60 * 1000;
  const slots: Date[] = [];
  for (const [from, until] of [
    [previous, start],
    [start, nextStart],
  ] as const) {
    for (let time = from.getTime(); time < until.getTime(); time += step) slots.push(new Date(time));
  }
  slots.push(nextStart);
  const upcoming = slots.find((slot) => slot.getTime() > now.getTime()) ?? nextStart;
  const todaySlots = slots.filter((slot) => slot >= start && slot < nextStart);
  return { upcoming, todaySlots, zone };
}

export function formatWhen(date: Date, timeZone: string, hour12: boolean) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: hour12 ? "h12" : "h23",
  }).format(date);
}
