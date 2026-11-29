// Ortszeit Europe/Berlin ohne Intl: rein arithmetisch nach EU-Sommerzeitregel
// (letzter Sonntag im März 01:00 UTC bis letzter Sonntag im Oktober 01:00 UTC).
// Bewusst ohne Intl, damit auch Hunderte Zeitstempel pro Request im
// CPU-Budget des Free-Plans bleiben.

const dstCache = new Map<number, [number, number]>();

function lastSundayUtc(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  const day = lastDay.getUTCDate() - lastDay.getUTCDay();
  return Date.UTC(year, month, day, 1) / 1000;
}

function dstRange(year: number): [number, number] {
  let range = dstCache.get(year);
  if (!range) {
    range = [lastSundayUtc(year, 2), lastSundayUtc(year, 9)];
    dstCache.set(year, range);
  }
  return range;
}

export function berlinOffsetSec(tsSec: number): number {
  const [start, end] = dstRange(new Date(tsSec * 1000).getUTCFullYear());
  return tsSec >= start && tsSec < end ? 7200 : 3600;
}

export interface BerlinParts {
  day: string; // YYYY-MM-DD
  hour: number; // 0..23
  minute: number;
  weekday: number; // 1 = Montag .. 7 = Sonntag
}

export function berlin(tsSec: number): BerlinParts {
  const d = new Date((tsSec + berlinOffsetSec(tsSec)) * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return {
    day: `${d.getUTCFullYear()}-${mm}-${dd}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay() || 7,
  };
}

/** Beginn eines Ortszeit-Tages (YYYY-MM-DD) als Unix-Sekunden. */
export function berlinDayStart(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d) / 1000;
  // Die Umstellung passiert um 01:00 UTC, der Offset um 00:00 UTC ist also
  // derselbe wie zur lokalen Mitternacht.
  return utcMidnight - berlinOffsetSec(utcMidnight);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
