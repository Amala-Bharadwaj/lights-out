const state = { mode: "replay", rule: "p_model", day: null, nextDay: 0, forecast: null, called: new Set() };
const fmt = d3.format(",");
const pct = v => `${Math.round(v * 100)}%`;
const color = d3.scaleSequential(t => d3.interpolateRgbBasis(["#1d1916", "#24404f", "#3f8fb3", "#8fd3ff", "#f4fbff"])(t)).domain([0, 1]);
const riskColor = p => (p == null ? "#15120f" : color(Math.min(1, Math.sqrt(p))));

let counties, byFips, stats, replay, paths, flagLayer, ringLayer;

async function init() {
  const [topo, cs, st, rp] = await Promise.all([
    d3.json("data/counties-10m.json"), d3.json("data/counties.json"), d3.json("data/stats.json"), d3.json("data/replay.json"),
    Model.load(),
  ]);
  counties = cs; stats = st; replay = rp;
  byFips = new Map(cs.map(c => [c.fips, c]));
  drawMap(topo);
  buildReplay();
  buildNext();
  document.getElementById("tab-replay").onclick = () => setMode("replay");
  document.getElementById("tab-next").onclick = () => setMode("next");
  pickDay(stats.per_day.reduce((a, b) => (b.n_out > a.n_out ? b : a)).date);
  snow();
}

function drawMap(topo) {
  const svg = d3.select("#map").attr("viewBox", "0 0 975 610");
  const path = d3.geoPath(d3.geoAlbersUsa().scale(1300).translate([487.5, 305]));
  const g = svg.append("g");
  const feats = topojson.feature(topo, topo.objects.counties).features;
  paths = g.selectAll("path.c").data(feats).join("path").attr("class", "c").attr("d", path).attr("fill", "#15120f")
    .on("mousemove", (e, d) => tip(e, d.id)).on("mouseleave", () => (document.getElementById("tip").style.opacity = 0));
  g.append("path").datum(topojson.mesh(topo, topo.objects.states, (a, b) => a !== b)).attr("class", "states").attr("d", path);
  g.append("path").datum(topojson.feature(topo, topo.objects.nation)).attr("class", "nation").attr("d", path);
  ringLayer = g.append("g");
  flagLayer = g.append("g");
  state.centroids = new Map(feats.map(f => [f.id, path.centroid(f)]).filter(([, c]) => !isNaN(c[0])));
  state.g = g;
  state.svg = svg;
  state.zoom = d3.zoom().scaleExtent([1, 8]).on("zoom", e => {
    g.attr("transform", e.transform);
    state.k = e.transform.k;
    resizeMarks();
  });
  svg.call(state.zoom);
}

function resizeMarks() {
  const k = state.k || 1;
  ringLayer.selectAll("circle").attr("r", 4.2 / Math.sqrt(k)).attr("stroke-width", 1.1 / k);
  flagLayer.selectAll("rect").each(function (d) {
    const c = state.centroids.get(d), w = 2.4 / Math.sqrt(k);
    d3.select(this).attr("x", c[0] - w / 2).attr("y", c[1] - w / 2).attr("width", w).attr("height", w).attr("stroke-width", 0.4 / k);
  });
}

function zoomTo(fipsList) {
  const pts = fipsList.map(f => state.centroids.get(f)).filter(p => p && !isNaN(p[0]));
  if (!pts.length) return;
  const [x0, x1] = d3.extent(pts, p => p[0]), [y0, y1] = d3.extent(pts, p => p[1]);
  const k = Math.max(1, Math.min(4, 0.75 / Math.max((x1 - x0 + 60) / 975, (y1 - y0 + 60) / 610)));
  const t = d3.zoomIdentity.translate(975 / 2, 610 / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  state.svg.transition().duration(1400).ease(d3.easeCubicInOut).call(state.zoom.transform, t);
}

function tip(e, fips) {
  const c = byFips.get(fips);
  if (!c) return;
  const el = document.getElementById("tip");
  let body = `<b>${c.name}, ${c.st}</b><br>${fmt(c.dme || 0)} Medicare patients on electric medical equipment`;
  const r = state.mode === "replay" ? state.rows?.get(fips) : state.nextRows?.get(fips);
  if (r) {
    body += `<br>Chance of losing power: <b>${pct(r.p)}</b>`;
    if (r.prcp != null) body += `<br>Rain or melted snow ${r.prcp.toFixed(1)} mm, high ${r.tmax.toFixed(1)} C, low ${r.tmin.toFixed(1)} C${r.gust > 0 ? `, gusts ${Math.round(r.gust)} knots` : ""}`;
    if (r.y != null) body += `<br>What happened: ${r.y ? `<span class="hot">${pct(r.s)} of homes lost power</span>` : `stayed on (${pct(r.s)} out at worst)`}`;
  }
  el.innerHTML = body;
  const box = document.getElementById("map-wrap").getBoundingClientRect();
  el.style.left = `${Math.min(e.clientX - box.left + 14, box.width - 280)}px`;
  el.style.top = `${e.clientY - box.top + 14}px`;
  el.style.opacity = 1;
}

function setMode(m) {
  state.mode = m;
  document.getElementById("tab-replay").setAttribute("aria-selected", m === "replay");
  document.getElementById("tab-next").setAttribute("aria-selected", m === "next");
  document.getElementById("panel-replay").classList.toggle("hidden", m !== "replay");
  document.getElementById("panel-next").classList.toggle("hidden", m !== "next");
  document.getElementById("lg-ring").parentElement.style.display = m === "replay" ? "" : "none";
  if (m === "replay") paint(); else if (state.forecast) paintNext(); else loadState(document.getElementById("state").value);
}

function buildReplay() {
  const list = document.getElementById("storm-list");
  const days = [...stats.per_day].sort((a, b) => b.n_out - a.n_out).slice(0, 12).sort((a, b) => a.date.localeCompare(b.date));
  for (const d of days) {
    const b = document.createElement("button");
    b.dataset.date = d.date;
    b.innerHTML = `<span>${d3.timeFormat("%b %-d, %Y")(new Date(d.date + "T12:00"))}</span><em>${d.n_out} counties dark</em>`;
    b.onclick = () => pickDay(d.date);
    list.append(b);
  }
  document.querySelectorAll(".rule").forEach(b => (b.onclick = () => {
    state.rule = b.dataset.k;
    document.querySelectorAll(".rule").forEach(x => x.classList.toggle("on", x === b));
    paint();
  }));
}

function pickDay(date) {
  state.day = date;
  document.querySelectorAll("#storm-list button").forEach(b => b.classList.toggle("on", b.dataset.date === date));
  const r = replay[date];
  state.rows = new Map(r.fips.map((f, i) => [f, { i, prcp: r.prcp[i], tmax: r.tmax[i], tmin: r.tmin[i], gust: r.gust[i], y: r.y[i], s: r.share_out[i] }]));
  paint(true);
}

function paint(zoom) {
  const r = replay[state.day];
  const key = state.rule;
  const vals = r[key];
  const ranked = d3.range(r.fips.length).sort((a, b) => vals[b] - vals[a]);
  const k = d3.sum(r.y);
  const top = ranked.slice(0, k);
  const scale = key === "p_ice" ? d3.scaleLinear().domain([0, d3.max(vals) || 1]).clamp(true) : v => v;
  for (const [f, row] of state.rows) row.p = key === "p_ice" ? null : vals[row.i];
  paths.transition().duration(500).attr("fill", d => {
    const row = state.rows.get(d.id);
    return row ? riskColor(scale(vals[row.i])) : "#15120f";
  });
  const out = r.fips.filter((f, i) => r.y[i]);
  ringLayer.selectAll("circle").data(out.filter(f => state.centroids.has(f)), d => d).join(
    en => en.append("circle").attr("class", "ring").attr("r", 0).call(s => s.transition().delay((d, i) => i * 4).duration(400).attr("r", 4.2 / Math.sqrt(state.k || 1))),
    up => up, ex => ex.remove())
    .attr("cx", d => state.centroids.get(d)?.[0] ?? -99).attr("cy", d => state.centroids.get(d)?.[1] ?? -99);
  const topF = top.map(i => r.fips[i]);
  flagLayer.selectAll("rect").data(topF.filter(f => state.centroids.has(f)), d => d).join("rect").attr("class", "flag")
    .attr("x", d => (state.centroids.get(d)?.[0] ?? -99) - 1.6).attr("y", d => (state.centroids.get(d)?.[1] ?? -99) - 1.6).attr("width", 3.2).attr("height", 3.2);
  const hits = top.filter(i => r.y[i]).length;
  const dmeHit = d3.sum(top.filter(i => r.y[i]), i => byFips.get(r.fips[i])?.dme || 0);
  const dmeAll = d3.sum(out, f => byFips.get(f)?.dme || 0);
  const day = stats.per_day.find(d => d.date === state.day);
  const label = { p_model: "Lights Out", p_hist: "Past outages only", p_ice: "Storm warning rule" };
  document.getElementById("score").innerHTML = `
    <div class="big">${hits}<small> of ${k}</small></div>
    <p>${k} counties lost power on this day. Calling the top ${k} on the <b>${label[key]}</b> list would have reached <b>${hits}</b> of them, where <b>${fmt(dmeHit)}</b> of the ${fmt(dmeAll)} people on electric medical equipment in the dark counties live.</p>
    <div class="bars">${["p_model", "p_hist", "p_ice"].map(m => `<div class="bar ${m === key ? "on" : ""}"><span>${label[m]}</span><i style="width:${(100 * day[m]) / k}%"></i><b>${day[m]}</b></div>`).join("")}</div>`;
  const ol = document.getElementById("call-replay");
  ol.innerHTML = "";
  for (const i of ranked.slice(0, 25)) {
    const c = byFips.get(r.fips[i]);
    const li = document.createElement("li");
    li.className = r.y[i] ? "hit" : "";
    li.innerHTML = `<span>${c ? `${c.name}, ${c.st}` : r.fips[i]}</span><em>${fmt(c?.dme || 0)} on equipment</em><b>${r.y[i] ? "lost power" : "stayed on"}</b>`;
    ol.append(li);
  }
  resizeMarks();
  if (zoom) zoomTo(out);
}

function buildNext() {
  const sel = document.getElementById("state");
  const states = [...new Set(counties.map(c => c.st))].filter(s => !["AK", "HI", "PR"].includes(s)).sort();
  sel.innerHTML = states.map(s => `<option ${s === "NY" ? "selected" : ""}>${s}</option>`).join("");
  sel.onchange = () => loadState(sel.value);
  document.getElementById("dl").onclick = download;
}

async function loadState(st) {
  const cs = counties.filter(c => c.st === st && c.hist_rate != null);
  const status = document.getElementById("next-status");
  status.innerHTML = `<p>Reading the Open-Meteo forecast for ${cs.length} counties in ${st}...</p>`;
  const out = [];
  for (let i = 0; i < cs.length; i += 80) {
    const part = cs.slice(i, i + 80);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${part.map(c => c.lat).join(",")}&longitude=${part.map(c => c.lon).join(",")}&daily=precipitation_sum,temperature_2m_max,temperature_2m_min,wind_gusts_10m_max&wind_speed_unit=kn&past_days=1&forecast_days=8&timezone=America%2FChicago`;
    const res = await (await fetch(url)).json();
    (Array.isArray(res) ? res : [res]).forEach((r, j) => out.push({ c: part[j], d: r.daily }));
  }
  const dates = out[0].d.time;
  state.forecast = { st, dates, rows: out.map(({ c, d }) => {
    const day = i => ({ prcp: d.precipitation_sum[i] ?? 0, tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], gust: d.wind_gusts_10m_max[i] ?? -1 });
    return { c, p: d3.range(1, 8).map(i => Model.prob(Model.features(c, day(i), day(i - 1), day(i + 1)))), w: d3.range(1, 8).map(day) };
  }) };
  const days = document.getElementById("days");
  days.innerHTML = "";
  d3.range(7).forEach(i => {
    const b = document.createElement("button");
    const worst = d3.max(state.forecast.rows, r => r.p[i]);
    b.innerHTML = `<span>${d3.timeFormat("%a %b %-d")(new Date(dates[i + 1] + "T12:00"))}</span><i style="height:${Math.max(3, worst * 40)}px"></i>`;
    b.onclick = () => { state.nextDay = i; paintNext(); };
    days.append(b);
  });
  state.nextDay = d3.maxIndex(d3.range(7), i => d3.sum(state.forecast.rows, r => r.p[i]));
  paintNext(true);
}

function paintNext(zoom) {
  const { rows, dates, st } = state.forecast;
  const i = state.nextDay;
  document.querySelectorAll("#days button").forEach((b, j) => b.classList.toggle("on", j === i));
  state.nextRows = new Map(rows.map(r => [r.c.fips, { p: r.p[i], ...r.w[i] }]));
  paths.transition().duration(500).attr("fill", d => (state.nextRows.has(d.id) ? riskColor(state.nextRows.get(d.id).p) : "#15120f"));
  ringLayer.selectAll("circle").remove();
  const ranked = [...rows].sort((a, b) => b.p[i] * (b.c.dme || 0) - a.p[i] * (a.c.dme || 0) || b.p[i] - a.p[i]);
  const expected = d3.sum(rows, r => r.p[i] * (r.c.dme || 0));
  const likely = rows.filter(r => r.p[i] >= 0.3);
  flagLayer.selectAll("rect").data(likely.map(r => r.c.fips).filter(f => state.centroids.has(f)), d => d).join("rect").attr("class", "flag")
    .attr("x", d => state.centroids.get(d)[0] - 1.6).attr("y", d => state.centroids.get(d)[1] - 1.6).attr("width", 3.2).attr("height", 3.2);
  const dayName = d3.timeFormat("%A, %B %-d")(new Date(dates[i + 1] + "T12:00"));
  document.getElementById("next-status").innerHTML = `
    <div class="big">${likely.length}<small> counties</small></div>
    <p>in ${st} have at least a 30 percent chance of losing power on <b>${dayName}</b>. About <b>${fmt(Math.round(expected))}</b> Medicare patients on electric medical equipment live in counties expected to go dark, weighting each county by its chance.</p>`;
  const ol = document.getElementById("call-next");
  ol.innerHTML = "";
  for (const r of ranked.slice(0, 25)) {
    const li = document.createElement("li");
    const id = `${r.c.fips}-${dates[i + 1]}`;
    li.innerHTML = `<label><input type="checkbox" ${state.called.has(id) ? "checked" : ""}><span>${r.c.name}</span></label><em>${pct(r.p[i])} chance, ${fmt(r.c.dme || 0)} on equipment</em>`;
    li.querySelector("input").onchange = e => (e.target.checked ? state.called.add(id) : state.called.delete(id));
    ol.append(li);
  }
  resizeMarks();
  if (zoom) zoomTo(rows.map(r => r.c.fips));
}

function download() {
  if (!state.forecast) return;
  const i = state.nextDay, { rows, dates } = state.forecast;
  const lines = [["county", "state", "date", "chance_of_outage", "medicare_patients_on_electric_equipment", "oxygen_patients"].join(",")];
  [...rows].sort((a, b) => b.p[i] - a.p[i]).forEach(r => lines.push([`"${r.c.name}"`, r.c.st, dates[i + 1], r.p[i].toFixed(3), r.c.dme ?? "", r.c.o2 ?? ""].join(",")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
  a.download = `lights-out-${state.forecast.st}-${dates[i + 1]}.csv`;
  a.click();
}

function snow() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = document.getElementById("snow"), ctx = cv.getContext("2d");
  const flakes = d3.range(90).map(() => ({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.6, v: 0.0004 + Math.random() * 0.0009 }));
  const size = () => { cv.width = innerWidth; cv.height = innerHeight; };
  size();
  addEventListener("resize", size);
  const tick = () => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "rgba(220,240,255,0.5)";
    for (const f of flakes) {
      f.y = (f.y + f.v) % 1; f.x = (f.x + f.v * 0.3) % 1;
      ctx.beginPath(); ctx.arc(f.x * cv.width, f.y * cv.height, f.r, 0, 7); ctx.fill();
    }
    if (!document.hidden) requestAnimationFrame(tick); else setTimeout(() => requestAnimationFrame(tick), 500);
  };
  tick();
}

init();
