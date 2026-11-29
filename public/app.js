"use strict";

const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const WD_LONG = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const WD_EN = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const BINS = 7;
const FEW_DAYS = 3;

const nf = new Intl.NumberFormat("de-DE");
const clockFmt = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const partsFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

const state = { area: 10001, weeks: 8, now: null, stats: null, day: null, heatGrid: null };
const $ = (id) => document.getElementById(id);
const tip = $("tip");

const pct = (r) => `${Math.round(r * 100)} %`;
const clock = (ts) => clockFmt.format(new Date(ts * 1000));
const span = (h) => `${h}–${h + 1} Uhr`;
const fmtDay = (iso) => dateFmt.format(new Date(`${iso}T00:00:00Z`));

function local(ts) {
  const p = {};
  for (const { type, value } of partsFmt.formatToParts(new Date(ts * 1000))) p[type] = value;
  const hour = Number(p.hour);
  const minute = Number(p.minute);
  return { wd: WD_EN[p.weekday], hour, minute, frac: hour + minute / 60 };
}

async function getJSON(path) {
  const res = await fetch(path, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

function gridOf(cells) {
  const g = Array.from({ length: 8 }, () => new Array(24).fill(null));
  for (const c of cells) g[c.wd][c.h] = c;
  return g;
}

const areaStats = () => state.stats?.areas?.[state.area] ?? { cells: [], days: 0, first: null, name: "" };

/* ---------- Tooltip ---------- */

function showTip(e, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const pad = 14;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + pad;
  let y = e.clientY + pad;
  if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
  if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => { tip.hidden = true; };

/* ---------- Live-Kacheln ---------- */

function renderLive() {
  const el = $("live");
  const now = state.now;
  if (!now) { el.innerHTML = ""; return; }
  const t = local(now.serverTime);

  el.innerHTML = now.areas.map((a) => {
    const s = a.latest;
    const selected = a.id === state.area ? " is-selected" : "";
    if (!s) {
      return `<button type="button" class="tile${selected}" data-area="${a.id}">
        <div class="tile-label">${a.name}</div>
        <div class="tile-value">–</div>
        <span class="meter"><span style="width:0"></span></span>
        <div class="tile-meta">Noch keine Messung. Die erste kommt innerhalb von 5 Minuten.</div>
      </button>`;
    }
    const ratio = s.capacity ? s.count / s.capacity : 0;
    const typical = (state.stats?.areas?.[a.id]?.cells ?? []).find((c) => c.wd === t.wd && c.h === t.hour);
    const age = Math.round((now.serverTime - s.ts) / 60);
    const meta = [age > 15
      ? `<span class="stale">Letzte Messung vor ${nf.format(age)} Min.</span>`
      : `Stand ${clock(s.ts)} Uhr`];
    if (s.count === 0) meta.push("vermutlich geschlossen");
    else meta.push(`${pct(ratio)} belegt`);
    if (typical && s.count > 0) meta.push(`üblich um diese Zeit ${pct(typical.ratio)}`);

    return `<button type="button" class="tile${selected}" data-area="${a.id}" aria-pressed="${a.id === state.area}">
      <div class="tile-label">${a.name}</div>
      <div class="tile-value">${nf.format(s.count)} <span class="of">/ ${nf.format(s.capacity)} Plätze</span></div>
      <span class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"
        aria-label="Belegung ${a.name}"><span style="width:${Math.min(100, ratio * 100)}%"></span></span>
      <div class="tile-meta">${meta.join(" · ")}</div>
    </button>`;
  }).join("");
}

/* ---------- Abdeckung ---------- */

function renderCoverage(error) {
  const el = $("coverage");
  if (error) { el.innerHTML = `<span class="warn">Daten konnten nicht geladen werden (${error}).</span>`; return; }
  const st = areaStats();
  if (!st.days) {
    el.textContent = "Noch keine Statistik für diesen Zeitraum. Sie wächst mit jedem Messpunkt.";
    return;
  }
  const scope = state.weeks ? `in den letzten ${state.weeks} Wochen` : "insgesamt";
  let txt = `Basis: ${nf.format(st.days)} ${st.days === 1 ? "Tag" : "Tage"} mit Messungen ${scope}, seit ${fmtDay(st.first)}.`;
  if (st.days < 14) txt += " Jeder Wochentag hat erst wenige Messtage, die Werte werden mit jeder Woche verlässlicher.";
  el.textContent = txt;
}

/* ---------- Empfehlung ---------- */

function bestWindows(cells) {
  const g = gridOf(cells);
  const rows = [];
  for (let wd = 1; wd <= 7; wd++) {
    const open = g[wd].filter(Boolean);
    if (!open.length) continue;
    let best = null;
    for (let h = 0; h < 23; h++) {
      const a = g[wd][h];
      const b = g[wd][h + 1];
      if (!a || !b) continue;
      const ratio = (a.ratio + b.ratio) / 2;
      if (!best || ratio < best.ratio) {
        best = { h, ratio, avg: (a.avg + b.avg) / 2, days: Math.min(a.days, b.days) };
      }
    }
    if (!best) continue;
    const dayAvg = open.reduce((s, c) => s + c.ratio, 0) / open.length;
    rows.push({ wd, best, dayAvg });
  }
  return rows.sort((x, y) => x.best.ratio - y.best.ratio);
}

function renderReco() {
  const el = $("reco");
  const rows = bestWindows(areaStats().cells);
  if (!rows.length) {
    el.innerHTML = `<li><p class="empty">Sobald es für einen Wochentag zwei geöffnete Stunden mit Daten gibt, steht hier die Empfehlung.</p></li>`;
    return;
  }
  el.innerHTML = rows.map((r, i) => `
    <li class="reco-row${i === 0 ? " is-best" : ""}">
      <span class="reco-day">${WD_LONG[r.wd - 1]}</span>
      <span class="reco-time">${r.best.h}–${r.best.h + 2} Uhr</span>
      <span class="meter" aria-hidden="true"><span style="width:${Math.min(100, r.best.ratio * 100)}%"></span></span>
      <span class="reco-val">${pct(r.best.ratio)}${r.best.days < FEW_DAYS ? `<span class="reco-few" title="Erst ${r.best.days} Messtag(e)">*</span>` : ""}</span>
      <span class="reco-dayavg">Tag Ø ${pct(r.dayAvg)}</span>
    </li>`).join("");
}

/* ---------- Heatmap ---------- */

function renderHeat() {
  const heat = $("heat");
  const legend = $("heatLegend");
  const table = $("heatTable");
  const cells = areaStats().cells;
  const g = gridOf(cells);
  state.heatGrid = g;

  if (!cells.length) {
    heat.innerHTML = `<p class="empty" style="grid-column:1/-1">Noch keine Daten. Nach ein paar Tagen füllt sich das Raster.</p>`;
    legend.innerHTML = "";
    table.innerHTML = "";
    return;
  }

  let hMin = 23, hMax = 0, maxR = 0;
  for (const c of cells) {
    hMin = Math.min(hMin, c.h);
    hMax = Math.max(hMax, c.h);
    maxR = Math.max(maxR, c.ratio);
  }
  const hours = [];
  for (let h = hMin; h <= hMax; h++) hours.push(h);
  const top = Math.max(0.1, Math.ceil(maxR * 10) / 10);
  const bin = (r) => Math.min(BINS - 1, Math.floor((r / top) * BINS));
  const todayWd = state.now ? local(state.now.serverTime).wd : 0;

  heat.style.setProperty("--cols", hours.length);
  heat.classList.toggle("dense", heat.clientWidth / hours.length < 30);

  let html = `<div></div>${hours.map((h) => `<div class="hx${h % 2 ? " odd" : ""}">${h}</div>`).join("")}`;
  for (let wd = 1; wd <= 7; wd++) {
    html += `<div class="hy${wd === todayWd ? " is-today" : ""}">${WD[wd - 1]}</div>`;
    for (const h of hours) {
      const c = g[wd][h];
      const label = c ? `${WD_LONG[wd - 1]} ${span(h)}: ${pct(c.ratio)}` : `${WD_LONG[wd - 1]} ${span(h)}: geschlossen oder keine Daten`;
      html += c
        ? `<div class="cell" style="background:var(--h${bin(c.ratio)})" data-wd="${wd}" data-h="${h}" aria-label="${label}"></div>`
        : `<div class="cell closed" data-wd="${wd}" data-h="${h}" aria-label="${label}"></div>`;
    }
  }
  heat.innerHTML = html;

  legend.innerHTML = `<span>0 %</span>${Array.from({ length: BINS }, (_, i) => `<span class="sw" style="background:var(--h${i})"></span>`).join("")}
    <span>${Math.round(top * 100)} %</span><span class="gap"></span>
    <span class="sw" style="background:var(--closed)"></span><span>geschlossen</span>`;

  table.innerHTML = `<table>
    <thead><tr><th scope="col">Tag</th>${hours.map((h) => `<th scope="col">${h} Uhr</th>`).join("")}</tr></thead>
    <tbody>${[1, 2, 3, 4, 5, 6, 7].map((wd) => `<tr><th scope="row">${WD_LONG[wd - 1]}</th>${hours.map((h) => {
      const c = g[wd][h];
      return `<td>${c ? pct(c.ratio) : "–"}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table>`;
}

function onHeatMove(e) {
  const cell = e.target.closest?.(".cell");
  if (!cell || !state.heatGrid) { hideTip(); return; }
  const wd = Number(cell.dataset.wd);
  const h = Number(cell.dataset.h);
  const c = state.heatGrid[wd][h];
  const head = `<b>${WD_LONG[wd - 1]}, ${span(h)}</b>`;
  if (!c) { showTip(e, `${head}<br><span class="muted">geschlossen oder noch keine Daten</span>`); return; }
  showTip(e, `${head}<br>Ø ${nf.format(Math.round(c.avg))} Personen · ${pct(c.ratio)}<br>
    <span class="muted">Spitze ${nf.format(c.peak)} · ${nf.format(c.days)} ${c.days === 1 ? "Messtag" : "Messtage"}</span>`);
}

/* ---------- Tageskurve ---------- */

function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

function pathOf(points, xs, ys, maxGap) {
  let d = "";
  let prev = null;
  for (const p of points) {
    d += `${!prev || p.x - prev.x > maxGap ? "M" : "L"}${xs(p.x).toFixed(1)},${ys(p.y).toFixed(1)}`;
    prev = p;
  }
  return d;
}

function renderToday() {
  const wrap = $("todayChart");
  const legend = $("todayLegend");
  const title = $("todayTitle");
  const day = state.day;
  const st = areaStats();
  if (!day) { wrap.innerHTML = ""; return; }

  const wdName = WD_LONG[day.weekday - 1];
  title.textContent = `${st.name || day.name}: heute im Vergleich zu einem typischen ${wdName}`;
  legend.innerHTML = `<span><span class="key key-today"></span>Heute</span>
    <span><span class="key key-typ"></span>Typischer ${wdName} (Ø je Stunde)</span>`;

  const typical = st.cells.filter((c) => c.wd === day.weekday).sort((a, b) => a.h - b.h);
  const samples = day.samples.map(([ts, y]) => ({ ts, y, x: local(ts).frac }));

  // x-Bereich: Öffnungsstunden aus der Statistik, sonst aus den heutigen Messungen
  let x0, x1;
  if (st.cells.length) {
    x0 = Math.min(...st.cells.map((c) => c.h));
    x1 = Math.max(...st.cells.map((c) => c.h)) + 1;
  } else {
    const open = samples.filter((s) => s.y > 0);
    x0 = open.length ? Math.floor(open[0].x) : 8;
    x1 = open.length ? Math.ceil(open[open.length - 1].x) : 23;
    if (x1 - x0 < 4) { x0 = Math.max(0, x0 - 2); x1 = Math.min(24, x1 + 2); }
  }
  const pts = samples.filter((s) => s.x >= x0 && s.x <= x1);
  const typPts = typical.map((c) => ({ x: c.h + 0.5, y: c.avg, c }));

  if (!pts.length && !typPts.length) {
    wrap.innerHTML = `<p class="empty">Für heute gibt es noch keine Messungen.</p>`;
    return;
  }

  const W = Math.max(320, wrap.clientWidth);
  const H = 260;
  const m = { l: 46, r: 84, t: 14, b: 30 };
  const yRaw = Math.max(10, ...pts.map((p) => p.y), ...typPts.map((p) => p.y));
  const step = niceStep(yRaw / 4);
  const yMax = Math.ceil(yRaw / step) * step;
  const xs = (x) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const ys = (y) => m.t + (1 - y / yMax) * (H - m.t - m.b);

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img"
    aria-label="Personen im Verlauf des heutigen Tages im Vergleich zum Durchschnitt">`;
  for (let v = step; v <= yMax; v += step) {
    svg += `<line class="gl" x1="${m.l}" x2="${W - m.r}" y1="${ys(v)}" y2="${ys(v)}"/>`;
  }
  for (let v = 0; v <= yMax; v += step) {
    svg += `<text class="ax" x="${m.l - 8}" y="${ys(v) + 4}" text-anchor="end">${nf.format(v)}</text>`;
  }
  svg += `<line class="base" x1="${m.l}" x2="${W - m.r}" y1="${ys(0)}" y2="${ys(0)}"/>`;
  const xStep = W < 560 ? 3 : 2;
  for (let h = Math.ceil(x0); h <= x1; h += 1) {
    if ((h - Math.ceil(x0)) % xStep) continue;
    svg += `<text class="ax" x="${xs(h)}" y="${H - 8}" text-anchor="middle">${h}:00</text>`;
  }

  if (typPts.length) {
    svg += `<path class="ln ln-typ" d="${pathOf(typPts, xs, ys, 1.01)}"/>`;
  }
  if (pts.length) {
    const line = pathOf(pts, xs, ys, 0.26);
    const first = pts[0];
    const last = pts[pts.length - 1];
    const contiguous = !line.slice(1).includes("M");
    if (contiguous) {
      svg += `<path class="area-today" d="${line}L${xs(last.x).toFixed(1)},${ys(0)}L${xs(first.x).toFixed(1)},${ys(0)}Z"/>`;
    }
    svg += `<path class="ln ln-today" d="${line}"/>`;
    svg += `<circle class="dot dot-today" cx="${xs(last.x)}" cy="${ys(last.y)}" r="4"/>`;
  }

  // Direkte Endbeschriftungen nur, wenn sie sich nicht in die Quere kommen
  const labels = [];
  if (pts.length) { const p = pts[pts.length - 1]; labels.push({ x: xs(p.x), y: ys(p.y), t: `Heute ${nf.format(p.y)}` }); }
  if (typPts.length) { const p = typPts[typPts.length - 1]; labels.push({ x: xs(p.x), y: ys(p.y), t: "Typisch" }); }
  const collide = labels.length === 2 && Math.abs(labels[0].y - labels[1].y) < 16 && Math.abs(labels[0].x - labels[1].x) < 90;
  if (!collide) {
    for (const l of labels) svg += `<text class="dlabel" x="${l.x + 9}" y="${l.y + 4}">${l.t}</text>`;
  }

  svg += `<g id="xh" visibility="hidden">
      <line class="xh-line" id="xhLine" y1="${m.t}" y2="${ys(0)}"/>
      <circle class="dot dot-typ" id="xhTyp" r="4"/>
      <circle class="dot dot-today" id="xhToday" r="4"/>
    </g>
    <rect id="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>
  </svg>`;
  wrap.innerHTML = svg;

  const svgEl = wrap.querySelector("svg");
  const xh = svgEl.querySelector("#xh");
  const xhLine = svgEl.querySelector("#xhLine");
  const xhToday = svgEl.querySelector("#xhToday");
  const xhTyp = svgEl.querySelector("#xhTyp");
  const cap = day.capacity || 0;

  const move = (e) => {
    const rect = svgEl.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const xv = x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0);
    if (xv < x0 || xv > x1) { xh.setAttribute("visibility", "hidden"); hideTip(); return; }

    let near = null;
    let dmin = Infinity;
    for (const p of pts) {
      const d = Math.abs(p.x - xv);
      if (d < dmin) { dmin = d; near = p; }
    }
    if (dmin > 0.25) near = null;
    const typ = typPts.find((p) => p.c.h === Math.floor(near ? near.x : xv));

    const cx = near ? xs(near.x) : px;
    xhLine.setAttribute("x1", cx);
    xhLine.setAttribute("x2", cx);
    xhToday.setAttribute("visibility", near ? "visible" : "hidden");
    if (near) { xhToday.setAttribute("cx", cx); xhToday.setAttribute("cy", ys(near.y)); }
    xhTyp.setAttribute("visibility", typ ? "visible" : "hidden");
    if (typ) { xhTyp.setAttribute("cx", xs(typ.x)); xhTyp.setAttribute("cy", ys(typ.y)); }
    xh.setAttribute("visibility", "visible");

    const hour = Math.floor(near ? near.x : xv);
    let html = `<b>${near ? `${clock(near.ts)} Uhr` : span(hour)}</b>`;
    html += near
      ? `<br><span class="k key-today"></span>Heute: ${nf.format(near.y)} Personen${cap ? ` · ${pct(near.y / cap)}` : ""}`
      : `<br><span class="k key-today"></span><span class="muted">Heute: keine Messung</span>`;
    html += typ
      ? `<br><span class="k key-typ"></span>Typisch ${span(typ.c.h)}: Ø ${nf.format(Math.round(typ.c.avg))}`
      : `<br><span class="k key-typ"></span><span class="muted">Typisch: keine Daten</span>`;
    showTip(e, html);
  };
  const leave = () => { xh.setAttribute("visibility", "hidden"); hideTip(); };
  svgEl.addEventListener("pointermove", move);
  svgEl.addEventListener("pointerdown", move);
  svgEl.addEventListener("pointerleave", leave);
}

/* ---------- Laden & Steuerung ---------- */

function renderAll() {
  renderLive();
  renderCoverage();
  renderReco();
  renderHeat();
  renderToday();
}

async function loadDay() {
  state.day = await getJSON(`/api/day?area=${state.area}`);
}

async function loadAll() {
  try {
    const [now, stats] = await Promise.all([getJSON("/api/now"), getJSON(`/api/stats?weeks=${state.weeks}`), loadDay()]);
    state.now = now;
    state.stats = stats;
    renderAll();
  } catch (err) {
    renderCoverage(err.message);
  }
}

async function refreshLive() {
  try {
    const [now] = await Promise.all([getJSON("/api/now"), loadDay()]);
    state.now = now;
    renderLive();
    renderToday();
  } catch (err) {
    renderCoverage(err.message);
  }
}

function setChecked(seg, btn) {
  for (const b of seg.querySelectorAll("button")) b.setAttribute("aria-checked", String(b === btn));
}

async function selectArea(area) {
  if (area === state.area) return;
  state.area = area;
  const seg = $("areaSeg");
  setChecked(seg, seg.querySelector(`[data-area="${area}"]`));
  renderLive();
  renderCoverage();
  renderReco();
  renderHeat();
  try {
    await loadDay();
    renderToday();
  } catch (err) {
    renderCoverage(err.message);
  }
}

$("areaSeg").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-area]");
  if (btn) selectArea(Number(btn.dataset.area));
});

$("live").addEventListener("click", (e) => {
  const tile = e.target.closest(".tile[data-area]");
  if (tile) selectArea(Number(tile.dataset.area));
});

$("rangeSeg").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-weeks]");
  if (!btn) return;
  setChecked($("rangeSeg"), btn);
  state.weeks = Number(btn.dataset.weeks);
  try {
    state.stats = await getJSON(`/api/stats?weeks=${state.weeks}`);
    renderAll();
  } catch (err) {
    renderCoverage(err.message);
  }
});

$("heat").addEventListener("pointermove", onHeatMove);
$("heat").addEventListener("pointerdown", onHeatMove);
$("heat").addEventListener("pointerleave", hideTip);
document.addEventListener("scroll", hideTip, { passive: true });

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { renderHeat(); renderToday(); }, 150);
});

loadAll();
setInterval(refreshLive, 5 * 60 * 1000);
