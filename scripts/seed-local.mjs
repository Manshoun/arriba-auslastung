// NUR FÜR LOKALE TESTS: erzeugt 8 Wochen ausgedachter Messwerte, damit das
// Dashboard schon vor echten Daten etwas zeigt. Wird über `npm run seed:local`
// ausschließlich in die lokale D1 (--local) geschrieben, nie in die echte.
import { mkdirSync, writeFileSync } from "node:fs";

const WEEKS = 8;
const STEP = 300;
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});
const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function parts(ts) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(new Date(ts * 1000))) p[type] = value;
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, weekday: WD[p.weekday] };
}

let seed = 42;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Fiktive Öffnungszeiten und Tagesprofile, nur damit die Muster plausibel aussehen.
const OPEN = { 1: [10, 22], 2: [10, 22], 3: [10, 22], 4: [10, 22], 5: [10, 23], 6: [9, 23], 7: [9, 21] };
const AREAS = [
  { id: 10001, cap: 1200, base: [0, 0.16, 0.13, 0.19, 0.15, 0.24, 0.48, 0.55], peak: [0, 16, 16, 16, 16, 17, 14, 13] },
  { id: 10002, cap: 135, base: [0, 0.22, 0.18, 0.25, 0.2, 0.35, 0.6, 0.62], peak: [0, 19, 19, 19, 19, 19, 16, 15] },
];

const now = Math.floor(Date.now() / 1000 / STEP) * STEP;
const start = now - WEEKS * 7 * 86400;
const samples = [];
const hourly = new Map();
let prev = new Map();

for (let ts = start; ts <= now; ts += STEP) {
  const p = parts(ts);
  const [o, c] = OPEN[p.weekday];
  const frac = p.hour + p.minute / 60;
  for (const a of AREAS) {
    let count = 0;
    if (frac >= o && frac < c) {
      const shape = Math.exp(-((frac - a.peak[p.weekday]) ** 2) / (2 * 3.2 ** 2));
      const ramp = Math.min(1, (frac - o) / 0.75, (c - frac) / 0.75);
      const target = a.cap * a.base[p.weekday] * (0.35 + 1.0 * shape) * ramp * (0.9 + rand() * 0.2);
      const last = prev.get(a.id) ?? target;
      count = Math.max(1, Math.round(last * 0.7 + target * 0.3 + (rand() - 0.5) * a.cap * 0.01));
    }
    prev.set(a.id, count);
    samples.push(`(${a.id},${ts},${count},${a.cap})`);
    const key = `${a.id}|${p.day}|${p.hour}`;
    const h = hourly.get(key) ?? { area: a.id, day: p.day, hour: p.hour, weekday: p.weekday, n: 0, sum: 0, cap: 0, peak: 0 };
    h.n += 1; h.sum += count; h.cap += a.cap; h.peak = Math.max(h.peak, count);
    hourly.set(key, h);
  }
}

let sql = "";
for (let i = 0; i < samples.length; i += 400) {
  sql += `INSERT OR REPLACE INTO samples (area, ts, count, capacity) VALUES ${samples.slice(i, i + 400).join(",")};\n`;
}
const hrows = [...hourly.values()].map((h) => `(${h.area},'${h.day}',${h.hour},${h.weekday},${h.n},${h.sum},${h.cap},${h.peak})`);
for (let i = 0; i < hrows.length; i += 400) {
  sql += `INSERT OR REPLACE INTO hourly (area, day, hour, weekday, n_samples, sum_count, sum_cap, peak) VALUES ${hrows.slice(i, i + 400).join(",")};\n`;
}

mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/seed.sql", sql);
console.log(`seed.sql: ${samples.length} samples, ${hrows.length} hourly rows (Demo-Daten, nur lokal)`);
