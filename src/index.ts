import { addDays, berlin, berlinDayStart } from "./time";

// Dieselbe Quelle, die das Widget auf arriba-erlebnisbad.de/besucherauslastung/ abfragt.
const UPSTREAM = "https://counter.ticos-systems.cloud/api/gates/counter";
const AREAS: Record<number, string> = { 10001: "Erlebnisbad", 10002: "Sauna" };
const AREA_IDS = Object.keys(AREAS).map(Number);

interface CounterItem {
  organizationUnitId: number;
  personCount: number;
  maxPersonCount: number;
}

interface SampleRow {
  ts: number;
  count: number;
  capacity: number;
}

interface CellRow {
  area: number;
  wd: number;
  h: number;
  days: number;
  avg: number;
  ratio: number;
  peak: number;
  cap: number;
}

interface CoverageRow {
  area: number;
  days: number;
  first: string;
}

const INSERT_SAMPLE =
  "INSERT OR REPLACE INTO samples (area, ts, count, capacity) VALUES (?1, ?2, ?3, ?4)";

// Rechnet die Stunde aus den Rohdaten neu, dadurch ist ein wiederholter Lauf harmlos.
const ROLLUP_HOUR = `
INSERT INTO hourly (area, day, hour, weekday, n_samples, sum_count, sum_cap, peak)
SELECT ?1, ?2, ?3, ?4, COUNT(*), SUM(count), SUM(capacity), MAX(count)
FROM samples WHERE area = ?1 AND ts >= ?5 AND ts < ?6
ON CONFLICT (area, day, hour) DO UPDATE SET
  weekday = excluded.weekday, n_samples = excluded.n_samples, sum_count = excluded.sum_count,
  sum_cap = excluded.sum_cap, peak = excluded.peak`;

async function collect(env: Env, tsSec: number): Promise<void> {
  const res = await fetch(`${UPSTREAM}?organizationUnitIds=${AREA_IDS.join(",")}`, {
    headers: {
      accept: "application/json",
      "user-agent": "arriba-auslastung-stats/1.0 (Cloudflare Worker; 1 Abruf alle 5 min)",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`upstream HTTP ${res.status}`);
  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error("upstream payload is not an array");

  const { day, hour, weekday } = berlin(tsSec);
  const hourStart = tsSec - (tsSec % 3600);
  const statements: D1PreparedStatement[] = [];
  const stored: Array<{ area: number; count: number; capacity: number }> = [];

  for (const item of data as Array<Partial<CounterItem>>) {
    const area = Number(item?.organizationUnitId);
    if (!(area in AREAS)) continue;
    const count = Math.max(0, Math.round(Number(item.personCount)));
    const capacity = Math.max(0, Math.round(Number(item.maxPersonCount)));
    if (!Number.isFinite(count) || !Number.isFinite(capacity)) continue;
    statements.push(env.DB.prepare(INSERT_SAMPLE).bind(area, tsSec, count, capacity));
    statements.push(
      env.DB.prepare(ROLLUP_HOUR).bind(area, day, hour, weekday, hourStart, hourStart + 3600),
    );
    stored.push({ area, count, capacity });
  }
  if (stored.length === 0) throw new Error("upstream payload has no known areas");

  await env.DB.batch(statements);
  console.log(JSON.stringify({ message: "sample stored", ts: tsSec, day, hour, stored }));
}

function json(body: unknown, maxAge = 0, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": maxAge > 0 ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function areaParam(url: URL): number | null {
  const area = Number(url.searchParams.get("area") ?? AREA_IDS[0]);
  return area in AREAS ? area : null;
}

const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;

/** Letzter Messpunkt je Bereich. */
async function apiNow(env: Env): Promise<Response> {
  const results = await env.DB.batch<SampleRow>(
    AREA_IDS.map((id) =>
      env.DB.prepare(
        "SELECT ts, count, capacity FROM samples WHERE area = ?1 ORDER BY ts DESC LIMIT 1",
      ).bind(id),
    ),
  );
  return json(
    {
      serverTime: nowSec(),
      areas: AREA_IDS.map((id, i) => ({ id, name: AREAS[id], latest: results[i].results[0] ?? null })),
    },
    60,
  );
}

/** Durchschnitt je Wochentag x Stunde, nur geöffnete Stunden (peak > 0). */
async function apiStats(env: Env, url: URL): Promise<Response> {
  const weeksRaw = Number.parseInt(url.searchParams.get("weeks") ?? "8", 10);
  const weeks = Number.isFinite(weeksRaw) ? Math.min(Math.max(weeksRaw, 0), 520) : 8;
  const today = berlin(nowSec()).day;
  const from = weeks > 0 ? addDays(today, -7 * weeks) : "0000-00-00";

  const [cells, coverage] = await env.DB.batch([
    env.DB.prepare(
      `SELECT area, weekday AS wd, hour AS h,
              COUNT(*) AS days,
              AVG(sum_count * 1.0 / n_samples) AS avg,
              AVG(sum_count * 1.0 / NULLIF(sum_cap, 0)) AS ratio,
              MAX(peak) AS peak,
              MAX(sum_cap / n_samples) AS cap
       FROM hourly WHERE day >= ?1 AND peak > 0
       GROUP BY area, weekday, hour`,
    ).bind(from),
    env.DB.prepare(
      `SELECT area, COUNT(DISTINCT day) AS days, MIN(day) AS first
       FROM hourly WHERE day >= ?1 AND peak > 0 GROUP BY area`,
    ).bind(from),
  ]);

  const areas: Record<string, unknown> = {};
  for (const id of AREA_IDS) {
    const cov = (coverage.results as unknown as CoverageRow[]).find((r) => r.area === id);
    areas[id] = {
      name: AREAS[id],
      days: cov?.days ?? 0,
      first: cov?.first ?? null,
      cells: (cells.results as unknown as CellRow[])
        .filter((c) => c.area === id)
        .map((c) => ({
          wd: c.wd,
          h: c.h,
          days: c.days,
          avg: round(c.avg, 1),
          ratio: round(c.ratio ?? 0),
          peak: c.peak,
          cap: c.cap,
        })),
    };
  }
  return json({ weeks, from: weeks > 0 ? from : null, today, areas }, 300);
}

/** Alle Messpunkte eines Ortszeit-Tages. */
async function apiDay(env: Env, url: URL): Promise<Response> {
  const area = areaParam(url);
  if (area === null) return json({ error: "unknown area" }, 0, 400);
  const day = url.searchParams.get("date") ?? berlin(nowSec()).day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: "date must be YYYY-MM-DD" }, 0, 400);

  const start = berlinDayStart(day);
  const end = berlinDayStart(addDays(day, 1));
  const { results } = await env.DB.prepare(
    "SELECT ts, count, capacity FROM samples WHERE area = ?1 AND ts >= ?2 AND ts < ?3 ORDER BY ts",
  )
    .bind(area, start, end)
    .all<SampleRow>();

  return json(
    {
      area,
      name: AREAS[area],
      date: day,
      weekday: berlin(start + 43_200).weekday,
      capacity: results.at(-1)?.capacity ?? null,
      samples: results.map((r) => [r.ts, r.count]),
    },
    60,
  );
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    // Alles außerhalb von /api/ liefert das Static-Assets-Binding (public/) aus.
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    if (request.method !== "GET") return json({ error: "method not allowed" }, 0, 405);

    try {
      switch (url.pathname) {
        case "/api/now":
          return await apiNow(env);
        case "/api/stats":
          return await apiStats(env, url);
        case "/api/day":
          return await apiDay(env, url);
        default:
          return json({ error: "not found" }, 0, 404);
      }
    } catch (e) {
      console.error(
        JSON.stringify({
          message: "request failed",
          path: url.pathname,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      return json({ error: "internal error" }, 0, 500);
    }
  },

  async scheduled(controller, env): Promise<void> {
    const ts = Math.floor(controller.scheduledTime / 60_000) * 60;
    try {
      await collect(env, ts);
    } catch (e) {
      console.error(
        JSON.stringify({
          message: "collect failed",
          ts,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      throw e;
    }
  },
} satisfies ExportedHandler<Env>;
