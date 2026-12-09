/* Neige Pyrénées — application (sans framework).
   Règle : une donnée absente s'affiche « non dispo », jamais une valeur inventée. */
'use strict';

const NA = 'non dispo';
const DATA_CACHE = 'neige-data-v1';
const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const JOURS_LONGS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { latest: null, grid: null, offline: false, map: null, mapReady: false, markers: [] };
const prefs = Object.assign({ fav: 'saint-lary', theme: 'auto', layer: 'neige', sat: false, st: true },
  JSON.parse(localStorage.getItem('prefs') || '{}'));
const savePrefs = () => localStorage.setItem('prefs', JSON.stringify(prefs));

/* ------------------------------------------------------------ Thème */
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && mq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#0d0f16' : '#3b2a8f';
  if (state.map && state.mapDark !== dark) { state.map.remove(); state.map = null; state.mapReady = false; if (location.hash.startsWith('#/carte')) initMap(); }
}
mq.addEventListener('change', applyTheme);
applyTheme();

/* ------------------------------------------------------------ Données */
async function getData(name) {
  const url = `data/${name}`;
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const c = await caches.open(DATA_CACHE).catch(() => null);
    if (c) c.put(url, r.clone());
    return r.json();
  } catch (e) {
    const c = await caches.open(DATA_CACHE).catch(() => null);
    const hit = c && (await c.match(url));
    if (hit) { state.offline = true; return hit.json(); }
    return null;
  }
}

async function loadAll() {
  state.offline = false;
  const [latest, grid] = await Promise.all([getData('latest.json'), getData('grid.json')]);
  state.latest = latest; state.grid = grid;
  const b = $('#banner');
  if (!latest) { b.hidden = false; b.textContent = 'Aucune donnée disponible (hors ligne et rien en mémoire).'; }
  else if (state.offline) { b.hidden = false; b.textContent = `Hors ligne. Données du ${fmtDateTime(latest.maj)}`; }
  else b.hidden = true;
  render();
}

/* ------------------------------------------------------------ Formats */
function fmtDateTime(iso) {
  if (!iso) return NA;
  const d = new Date(iso);
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function ago(iso) {
  if (!iso) return NA;
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 60) return `il y a ${m} min`;
  if (m < 48 * 60) return `il y a ${Math.round(m / 60)} h`;
  return `il y a ${Math.round(m / 1440)} j`;
}
const dayShort = (s) => { const d = new Date(s + 'T12:00'); return `${JOURS[d.getDay()]} ${d.getDate()}`; };
const dayLong = (s) => { const d = new Date(s + 'T12:00'); return `${JOURS_LONGS[d.getDay()]} ${d.getDate()}`; };
const cm = (v) => (v == null ? NA : `${Math.round(v)} cm`);
const num = (v, u = '') => (v == null ? '–' : `${Math.round(v)}${u}`);

/* ------------------------------------------------------------ Routage */
const views = { home: '#view-home', map: '#view-map', station: '#view-station', avalanche: '#view-avalanche', settings: '#view-settings' };
function route() {
  const h = location.hash || '#/';
  let v = 'home';
  if (h.startsWith('#/carte')) v = 'map';
  else if (h.startsWith('#/station/')) v = 'station';
  else if (h.startsWith('#/avalanche')) v = 'avalanche';
  else if (h.startsWith('#/reglages')) v = 'settings';
  for (const [k, sel] of Object.entries(views)) $(sel).hidden = k !== v;
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (v === 'station' ? 'home' : v)));
  if (v === 'map') { initMap(); if (state.map) setTimeout(() => state.map.resize(), 50); }
  if (v === 'station') renderStation(decodeURIComponent(h.slice(10)));
  if (v !== 'station') window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ------------------------------------------------------------ Accueil */
function stationById(id) { return state.latest?.stations.find((s) => s.id === id); }
function fc(id) { return state.latest?.previsions?.[id]; }
function today(f, niveau) { return f?.[niveau]?.jours?.[2]; }

function seasonLine(s) {
  const m = new Date().getMonth() + 1;
  const hors = m >= 5 && m <= 11;
  if (s.ouverture_prevue) return `Ouverture prévue : ${esc(s.ouverture_prevue)}${s.fermeture_prevue ? ', fermeture prévue : ' + esc(s.fermeture_prevue) : ''}`;
  return hors ? `Hors saison. Dates d'ouverture : <span class="na">${NA}</span>` : '';
}

function stationCard(s) {
  const f = fc(s.id);
  const h = today(f, 'haut'), b = today(f, 'bas');
  const fav = s.id === prefs.fav ? '<span class="fav-star" title="Station préférée">★</span> ' : '';
  const season = seasonLine(s);
  return `<a class="card st" href="#/station/${s.id}">
    <div class="st-head"><span class="st-name">${fav}${esc(s.nom)}</span><span class="st-alt">${s.alt_bas}–${s.alt_haut} m</span></div>
    <div class="row"><span class="chip na">Ouvert/fermé : ${NA}</span><span class="chip na">Pistes : ${NA}</span></div>
    <div class="kv">
      <div><b>${num(b?.neige_cm)}</b><span>cm en bas*</span></div>
      <div><b>${num(h?.neige_cm)}</b><span>cm en haut*</span></div>
      <div><b>${num(h?.iso0_m)}</b><span>m isotherme 0°</span></div>
    </div>
    <div class="row"><span class="tag">Neige prévue (haut)</span>
      <span>24 h : <b>${cm(f?.haut?.neige_24h_cm)}</b></span><span>72 h : <b>${cm(f?.haut?.neige_72h_cm)}</b></span><span>7 j : <b>${cm(f?.haut?.neige_7j_cm)}</b></span></div>
    <div class="row"><span class="tag">Avalanche</span><span class="na">${NA} (V2)</span></div>
    ${season ? `<div class="row">${season}</div>` : ''}
  </a>`;
}

function render() {
  const L = state.latest;
  if (!L) { $('#home-date').textContent = 'Données non dispo'; return; }
  const now = new Date();
  $('#home-date').textContent = `${JOURS_LONGS[now.getDay()]} ${now.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} · données ${ago(L.maj)}`;

  // Reco
  const r = L.reco || {};
  const st = stationById(r.station);
  $('#reco').innerHTML = `<div class="label">Aujourd'hui, va skier à</div>
    <div class="where">${st ? esc(st.nom) : NA}</div>
    <p>${esc(r.texte || 'Recommandation non dispo.')}</p>
    <div class="warn">${esc(r.avertissement || '')} <a href="#/reglages">Comment c'est calculé ?</a></div>`;

  const main = ['saint-lary', 'piau-engaly', 'grand-tourmalet', 'cauterets'];
  const order = (ids) => ids.sort((a, b) => (b === prefs.fav) - (a === prefs.fav));
  const sts = L.stations;
  const favIsOther = !sts.find((s) => s.id === prefs.fav && s.groupe !== 'autre');
  const mainIds = order(main.filter((id) => stationById(id)));
  if (favIsOther && stationById(prefs.fav)) mainIds.unshift(prefs.fav);
  $('#cards-main').innerHTML = mainIds.map((id) => stationCard(stationById(id))).join('');
  $('#cards-sec').innerHTML = order(sts.filter((s) => s.groupe === 'secondaire').map((s) => s.id)).map((id) => stationCard(stationById(id))).join('');

  // Classement du jour : toutes les stations, calculé par update.py avec les mêmes règles que la recommandation
  const cl = (r.classement || []).filter((c) => stationById(c.id));
  const ligne = (c, i) => {
    const s = stationById(c.id);
    const etat = c.soupe ? '<span class="chip bad">soupe</span>' : (c.bon ? '<span class="chip good">bon</span>' : '');
    return `<a class="li" href="#/station/${s.id}"><span><b>${i + 1}. ${esc(s.nom)}</b> ${etat}<br><span class="muted">${s.pays} · ${s.alt_haut} m · ${c.km} km</span></span><span class="n">${num(c.neige_haut, ' cm')}</span><span class="n">${num(c.neige_bas, ' cm')}</span></a>`;
  };
  const tete = `<div class="li muted"><span>Station · pays · sommet · distance à vol d'oiseau de Saint-Lary</span><span>haut*</span><span>bas*</span></div>`;
  $('#cards-top').innerHTML = cl.length ? tete + cl.slice(0, 5).map(ligne).join('') : `<p class="muted">Classement ${NA}</p>`;
  $('#nb-autres').textContent = cl.length > 5 ? `(${cl.length - 5} de plus)` : '';
  $('#cards-all').innerHTML = cl.slice(5).map((c, i) => ligne(c, i + 5)).join('');

  $('#home-foot').innerHTML = `* Neige calculée par le modèle Open-Meteo aux altitudes du bas et du haut, et non mesurée en station. L'app ne récupère pas l'état officiel (ouverture, pistes, hauteurs mesurées). Chaque fiche station donne le lien vers son site officiel. Mise à jour le ${fmtDateTime(L.maj)}.`;

  renderSettings();
  if (state.mapReady) { refreshOverlay(); refreshMarkers(); }
  if (location.hash.startsWith('#/station/')) renderStation(decodeURIComponent(location.hash.slice(10)));
}

/* ------------------------------------------------------------ Fiche station */
function svgChart({ labels, series, unit, refs = [], min0 = true }) {
  const W = 360, H = 170, L = 38, R = 8, T = 10, B = 24;
  const all = series.flatMap((s) => s.vals).concat(refs.map((r) => r.v)).filter((v) => v != null);
  if (!all.length) return `<p class="muted">${NA}</p>`;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (min0) lo = Math.min(0, lo);
  if (hi === lo) hi = lo + 1;
  // graduations « rondes » (1, 2, 5, 10, 20, 50…)
  const raw = (hi - lo) / 4, p10 = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p10).find((s) => s >= raw);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const n = labels.length, cw = (W - L - R) / n;
  const x = (i) => L + cw * (i + 0.5), y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const ticks = Math.round((hi - lo) / step);
  let g = '';
  for (let k = 0; k <= ticks; k++) {
    const v = lo + step * k;
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${L - 5}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
  }
  if (lo < 0 && hi > 0) g += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ink2)" stroke-width="1"/>`;
  labels.forEach((l, i) => { g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${l}</text>`; });
  for (const r of refs) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(r.v)}" y2="${y(r.v)}" stroke="var(--ink2)" stroke-dasharray="4 4" stroke-width="1"/>
      <text x="${W - R - 2}" y="${y(r.v) - 4}" text-anchor="end">${r.label}</text>`;
  }
  const bars = series.filter((s) => s.type === 'bar');
  bars.forEach((s, bi) => {
    const bw = Math.min(22, cw * 0.6 / bars.length);
    s.vals.forEach((v, i) => {
      if (v == null || v <= 0) return;
      const bx = x(i) - (bw * bars.length) / 2 + bi * bw + 1, top = y(v), base = y(Math.max(lo, 0));
      const hgt = Math.max(1, base - top);
      g += `<path d="M${bx},${base} V${top + Math.min(4, hgt)} q0,-4 4,-4 h${bw - 10} q4,0 4,4 V${base} Z" fill="${s.color}"/>`;
    });
  });
  for (const s of series.filter((s) => s.type !== 'bar')) {
    let d = '', pen = false;
    s.vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i)},${y(v)} `; pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="6 4"' : ''}/>`;
    s.vals.forEach((v, i) => { if (v != null) g += `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`; });
  }
  // zones tactiles par jour
  labels.forEach((l, i) => { g += `<rect class="hit" data-i="${i}" x="${L + cw * i}" y="${T}" width="${cw}" height="${H - T - B}" fill="transparent"/>`; });
  g += `<line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--ink2)" stroke-width="1" visibility="hidden"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

function chartBlock(id, title, legend, cfg, tipFn) {
  const lg = legend.map((l) => `<span><i class="${l.sq ? 'sq' : ''}" style="background:${l.color}"></i>${l.name}</span>`).join('');
  return `<div class="chart" id="${id}"><h4>${title}</h4><div class="lg">${lg}</div>${svgChart(cfg)}<div class="tip">Touche un jour pour le détail.</div></div>`;
}

function wireTips(el, tipFn, n) {
  const svg = el.querySelector('svg'); if (!svg) return;
  const cross = svg.querySelector('.cross'), tip = el.querySelector('.tip');
  svg.querySelectorAll('.hit').forEach((r) => {
    const show = () => {
      const i = +r.dataset.i, cx = +r.getAttribute('x') + +r.getAttribute('width') / 2;
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
      tip.innerHTML = tipFn(i);
    };
    r.addEventListener('pointerenter', show); r.addEventListener('click', show);
  });
}

function renderStation(id) {
  const s = stationById(id), el = $('#view-station');
  if (!s) { el.innerHTML = `<a class="back" href="#/">‹ Retour</a><p>Station inconnue ou données non dispo.</p>`; return; }
  const f = fc(id);
  const H = f?.haut?.jours?.slice(2, 9) || [], B = f?.bas?.jours?.slice(2, 9) || [];
  const labels = H.map((d) => dayShort(d.date).replace(' ', ' '));
  const lpn = (d) => (d.iso0_m == null ? null : d.iso0_m - 300); // limite pluie-neige ≈ isotherme − 300 m
  const C = getComputedStyle(document.documentElement);
  const col = (v) => C.getPropertyValue(v).trim();

  el.innerHTML = `<a class="back" href="#/">‹ Accueil</a>
  <header class="top"><h1>${esc(s.nom)}</h1><p class="sub">${s.pays} · domaine ${s.alt_bas}–${s.alt_haut} m</p></header>
  <section class="card">
    <h3>État officiel de la station</h3>
    <div class="row"><span class="chip na">Ouvert/fermé : ${NA}</span><span class="chip na">Pistes ouvertes : ${NA}</span><span class="chip na">Neige mesurée : ${NA}</span></div>
    <p class="muted">L'app ne récupère pas ces informations : aucune source ouverte fiable n'existe pour l'instant. Le bulletin officiel est sur le site de la station.</p>
    ${s.site ? `<div class="btns"><a class="btn" href="${esc(s.site)}" target="_blank" rel="noopener">Site officiel ↗</a><a class="btn ghost" href="${esc(s.site)}" target="_blank" rel="noopener">Webcams ↗</a></div><p class="muted">Webcams : rubrique « webcams » du site officiel.</p>` : `<p><b>Lien officiel : ${NA}</b></p>`}
    ${seasonLine(s) ? `<p>${seasonLine(s)}</p>` : ''}
  </section>
  <section class="card">
    <h3>Prévisions 7 jours <span class="muted">(modélisées)</span></h3>
    ${!H.length ? `<p>${NA}</p>` : `
    ${chartBlock('c-neige', 'Neige (cm)', [{ name: 'Au sol en haut', color: col('--haut') }, { name: 'Au sol en bas', color: col('--bas') }, { name: 'Chute du jour (haut)', color: col('--chute'), sq: 1 }],
      { labels, unit: 'cm', series: [{ type: 'bar', vals: H.map((d) => d.chute_cm), color: col('--chute') }, { vals: H.map((d) => d.neige_cm), color: col('--haut') }, { vals: B.map((d) => d.neige_cm), color: col('--bas') }] })}
    ${chartBlock('c-temp', 'Températures (°C, min et max)', [{ name: `Haut ${s.alt_haut} m`, color: col('--haut') }, { name: `Bas ${s.alt_bas} m`, color: col('--bas') }, { name: 'trait plein : maximum, pointillés : minimum', color: 'transparent' }],
      { labels, min0: false, series: [{ vals: H.map((d) => d.tmax), color: col('--haut') }, { vals: H.map((d) => d.tmin), color: col('--haut'), dash: 1 }, { vals: B.map((d) => d.tmax), color: col('--bas') }, { vals: B.map((d) => d.tmin), color: col('--bas'), dash: 1 }] })}
    ${chartBlock('c-iso', 'Isotherme 0 °C et limite pluie-neige (m)', [{ name: 'Isotherme 0 °C (max en journée)', color: col('--haut') }, { name: 'Limite pluie-neige (estimée)', color: col('--bas') }],
      { labels, min0: false, refs: [{ v: s.alt_haut, label: `sommet ${s.alt_haut} m` }, { v: s.alt_bas, label: `bas ${s.alt_bas} m` }], series: [{ vals: H.map((d) => d.iso0_m), color: col('--haut') }, { vals: H.map(lpn), color: col('--bas') }] })}
    ${chartBlock('c-vent', 'Vent au sommet (km/h)', [{ name: 'Vent moyen max', color: col('--bas') }, { name: 'Rafales max', color: col('--haut') }],
      { labels, series: [{ vals: H.map((d) => d.vent_kmh), color: col('--bas') }, { vals: H.map((d) => d.rafale_kmh), color: col('--haut') }] })}
    <details><summary class="muted">Voir le tableau</summary>
      <table class="data"><tr><th>Jour</th><th>Sol haut</th><th>Sol bas</th><th>Chute</th><th>Pluie bas</th><th>Iso 0°</th><th>Rafales</th></tr>
      ${H.map((d, i) => `<tr><td>${dayShort(d.date)}</td><td>${num(d.neige_cm)}</td><td>${num(B[i]?.neige_cm)}</td><td>${num(d.chute_cm)}</td><td>${num(B[i]?.pluie_mm)}</td><td>${num(d.iso0_m)}</td><td>${num(d.rafale_kmh)}</td></tr>`).join('')}
      </table></details>
    <p class="muted">Source : Open-Meteo, mis à jour ${ago(state.latest.sources?.meteo_stations?.maj)}. Limite pluie-neige ≈ isotherme 0 °C − 300 m (règle usuelle).</p>`}
  </section>`;
  if (!H.length) return;
  const d = (i) => `<b>${dayLong(H[i].date)}</b> · `;
  wireTips($('#c-neige'), (i) => `${d(i)}haut ${cm(H[i].neige_cm)}, bas ${cm(B[i]?.neige_cm)}, chute ${cm(H[i].chute_cm)}`);
  wireTips($('#c-temp'), (i) => `${d(i)}haut ${num(H[i].tmin)}/${num(H[i].tmax)} °C · bas ${num(B[i]?.tmin)}/${num(B[i]?.tmax)} °C`);
  wireTips($('#c-iso'), (i) => `${d(i)}isotherme ${num(H[i].iso0_m, ' m')} · pluie-neige ≈ ${num(lpn(H[i]), ' m')}`);
  wireTips($('#c-vent'), (i) => `${d(i)}vent ${num(H[i].vent_kmh, ' km/h')}, rafales ${num(H[i].rafale_kmh, ' km/h')}`);
}

/* ------------------------------------------------------------ Carte */
// Échelles : blanc/bleu clair → bleu → violet → magenta foncé
const SCALES = {
  neige: { titre: 'Hauteur de neige au sol (cm, modélisée)', stops: [[1, '#f4f9ff'], [10, '#d4e9ff'], [25, '#a3ceff'], [50, '#6aa5f5'], [80, '#4f74e3'], [120, '#6a4fd6'], [170, '#8f3fc8'], [230, '#b52fae'], [300, '#c41b84'], [400, '#7d0a52']] },
  frais: { titre: 'Neige fraîche prévue (cm)', stops: [[1, '#f4f9ff'], [3, '#d4e9ff'], [5, '#a3ceff'], [10, '#6aa5f5'], [20, '#4f74e3'], [30, '#6a4fd6'], [50, '#8f3fc8'], [80, '#b52fae'], [120, '#c41b84'], [180, '#7d0a52']] },
  iso: { titre: 'Isotherme 0 °C (m, max en journée)', stops: [[0, '#2c5fa8'], [1000, '#5f93d1'], [1600, '#a9c9ec'], [2000, '#eeeeee'], [2400, '#f6c08a'], [2900, '#e57a3c'], [3600, '#b8321f']], always: true },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function colorAt(scale, v) {
  const st = scale.stops;
  if (v == null || Number.isNaN(v)) return null;
  if (!scale.always && v < 0.5) return null;
  if (v <= st[0][0]) return hex(st[0][1]);
  for (let k = 1; k < st.length; k++) {
    if (v <= st[k][0]) {
      const t = (v - st[k - 1][0]) / (st[k][0] - st[k - 1][0]);
      const a = hex(st[k - 1][1]), b = hex(st[k][1]);
      return a.map((x, i) => Math.round(x + (b[i] - x) * t));
    }
  }
  return hex(st[st.length - 1][1]);
}

function layerValues(layer, day) {
  const G = state.grid; if (!G) return null;
  const n = G.nx * G.ny, D = G.jours.length;
  if (layer === 'neige') return { scale: SCALES.neige, v: G.neige_cm[day] };
  if (layer === 'iso') return { scale: SCALES.iso, v: G.iso0_m[day] };
  const span = layer === 'f24' ? 1 : layer === 'f72' ? 3 : 7;
  const v = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    let s = 0, ok = false;
    for (let d = day; d < Math.min(D, day + span); d++) { const x = G.chute_cm[d][i]; if (x != null) { s += x; ok = true; } }
    v[i] = ok ? s : null;
  }
  return { scale: SCALES.frais, v };
}

function sampleGrid(v, lon, lat) {
  const G = state.grid; if (!G || !v) return null;
  const [x0, y0, , y1] = [G.bbox[0], G.bbox[1], G.bbox[2], G.bbox[3]];
  const fx = (lon - x0) / G.pas, fy = (y1 - lat) / G.pas;
  if (fx < 0 || fy < 0 || fx > G.nx - 1 || fy > G.ny - 1) return undefined;
  const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const at = (a, b) => v[Math.min(b, G.ny - 1) * G.nx + Math.min(a, G.nx - 1)];
  const q = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
  if (q.some((x) => x == null)) return null;
  return (q[0] * (1 - tx) + q[1] * tx) * (1 - ty) + (q[2] * (1 - tx) + q[3] * tx) * ty;
}

function renderCanvas(layer, day) {
  const G = state.grid, lv = layerValues(layer, day);
  if (!G || !lv) return null;
  const S = 10, W = (G.nx - 1) * S + 1, H = (G.ny - 1) * S + 1;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const lon = G.bbox[0] + (px / S) * G.pas, lat = G.bbox[3] - (py / S) * G.pas;
      const val = sampleGrid(lv.v, lon, lat);
      const c = colorAt(lv.scale, val);
      if (!c) continue;
      const o = (py * W + px) * 4;
      // bord adouci : les très faibles valeurs (1 à 5) apparaissent progressivement
      const a = lv.scale.always ? 1 : Math.min(1, (val - 0.5) / 4.5);
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = Math.round(225 * a);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL();
}

function legendHTML(layer) {
  if (layer === 'aucun' || !state.grid) return `<div class="lt">${state.grid ? 'Aucune couleur' : 'Grille de neige : ' + NA}</div>`;
  const sc = layer === 'neige' ? SCALES.neige : layer === 'iso' ? SCALES.iso : SCALES.frais;
  const st = sc.stops, lo = st[0][0], hi = st[st.length - 1][0];
  const grad = st.map(([v, c]) => `${c} ${((v - lo) / (hi - lo)) * 100}%`).join(',');
  const shown = st.filter((_, k) => k % 2 === 0 || k === st.length - 1);
  const titre = layer.startsWith('f') ? sc.titre.replace('prévue', `prévue ${layer === 'f24' ? '24 h' : layer === 'f72' ? '72 h' : '7 jours'}`) : sc.titre;
  return `<div class="lt">${titre}</div><div class="bar" style="background:linear-gradient(90deg,${grad})"></div>
    <div class="ticks">${shown.map(([v]) => `<span>${v}</span>`).join('')}</div>`;
}

function dayIdx() { return +$('#day').value; }
function refreshOverlay() {
  const m = state.map; if (!m || !state.mapReady) return;
  const layer = prefs.layer, day = dayIdx(), G = state.grid;
  $('#legend').innerHTML = legendHTML(layer);
  const dates = G?.jours || [];
  $('#day-label').textContent = day === 0 ? "Aujourd'hui" : dates[day] ? dayShort(dates[day]) + ` (J+${day})` : `J+${day}`;
  $('#grid-maj').textContent = G ? `Grille ${ago(G.maj)}.` : '';
  $('#map-title').textContent = layer === 'aucun' ? 'Relief' : (layer === 'neige' ? 'Neige au sol' : layer === 'iso' ? 'Isotherme 0 °C' : `Fraîche ${layer === 'f24' ? '24 h' : layer === 'f72' ? '72 h' : '7 j'}`) + ' · ' + $('#day-label').textContent;
  const url = layer === 'aucun' ? null : renderCanvas(layer, day);
  const src = m.getSource('snow');
  if (!url || !G) { if (m.getLayer('snow')) m.setLayoutProperty('snow', 'visibility', 'none'); return; }
  // l'image va du premier au dernier point de grille : ses coins sont ces points
  const c2 = [[G.bbox[0], G.bbox[3]], [G.bbox[2], G.bbox[3]], [G.bbox[2], G.bbox[1]], [G.bbox[0], G.bbox[1]]];
  if (src) src.updateImage({ url, coordinates: c2 });
  else {
    m.addSource('snow', { type: 'image', url, coordinates: c2 });
    m.addLayer({ id: 'snow', type: 'raster', source: 'snow', paint: { 'raster-opacity': 0.78, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, state.labelLayer);
  }
  m.setLayoutProperty('snow', 'visibility', 'visible');
}

function refreshSat() {
  const m = state.map; if (!m || !state.mapReady) return;
  const date = state.latest?.satellite?.dates?.VIIRS_NOAA20_NDSI_Snow_Cover;
  $('#sat-date').textContent = date ? `(${dayShort(date)})` : `(${NA})`;
  if (m.getLayer('sat')) m.removeLayer('sat');
  if (m.getSource('sat')) m.removeSource('sat');
  if (!prefs.sat || !date) return;
  m.addSource('sat', { type: 'raster', tileSize: 256, maxzoom: 8, attribution: 'NASA GIBS / VIIRS',
    tiles: [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_NDSI_Snow_Cover/default/${date}/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`] });
  m.addLayer({ id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-opacity': 0.75 } }, m.getLayer('snow') ? 'snow' : state.labelLayer);
}

function stationPopup(s) {
  const h = today(fc(s.id), 'haut'), b = today(fc(s.id), 'bas');
  new maplibregl.Popup({ offset: 12, maxWidth: '280px' }).setLngLat([s.lon, s.lat]).setHTML(
    `<div class="pop"><h4>${esc(s.nom)}</h4><div>Neige modélisée : bas ${cm(b?.neige_cm)}, haut ${cm(h?.neige_cm)}</div>
     <div>Prévu 72 h : ${cm(fc(s.id)?.haut?.neige_72h_cm)}</div><a class="btn" href="#/station/${s.id}">Voir la fiche</a></div>`).addTo(state.map);
}

function refreshMarkers() {
  const m = state.map; if (!m || !state.mapReady || !state.latest) return;
  const dark = state.mapDark;
  const gj = { type: 'FeatureCollection', features: state.latest.stations.map((s) => ({ type: 'Feature',
    properties: { id: s.id, nom: s.nom, rang: s.groupe === 'principale' ? 0 : s.groupe === 'secondaire' ? 1 : 2 },
    geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) };
  if (m.getSource('st')) m.getSource('st').setData(gj);
  else {
    m.addSource('st', { type: 'geojson', data: gj });
    m.addLayer({ id: 'st-dot', type: 'circle', source: 'st', paint: {
      'circle-radius': ['match', ['get', 'rang'], 0, 9, 1, 7, 5], 'circle-color': ['match', ['get', 'rang'], 2, '#ffffff', '#3b2a8f'],
      'circle-stroke-color': ['match', ['get', 'rang'], 2, '#3b2a8f', '#ffffff'], 'circle-stroke-width': 2.5 } });
    m.addLayer({ id: 'st-label', type: 'symbol', source: 'st', layout: {
      'text-field': ['get', 'nom'], 'text-font': ['Noto Sans Bold'], 'text-size': ['match', ['get', 'rang'], 0, 14, 12],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9, 'text-optional': true,
      'symbol-sort-key': ['get', 'rang'] },
      paint: { 'text-color': dark ? '#ffffff' : '#11131a', 'text-halo-color': dark ? '#000000' : '#ffffff', 'text-halo-width': 1.8 } });
  }
  for (const id of ['st-dot', 'st-label']) m.setLayoutProperty(id, 'visibility', prefs.st ? 'visible' : 'none');
}

async function onMapTap(e) {
  const hit = prefs.st && state.map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], { layers: ['st-dot', 'st-label'] })[0];
  if (hit) { stationPopup(stationById(hit.properties.id)); return; }
  const { lng, lat } = e.lngLat, G = state.grid, day = dayIdx(), layer = prefs.layer;
  const pop = new maplibregl.Popup({ maxWidth: '290px' }).setLngLat(e.lngLat).setHTML('<div class="pop">Calcul…</div>').addTo(state.map);
  const neige = sampleGrid(G?.neige_cm?.[day], lng, lat);
  const lv = layer !== 'aucun' && layer !== 'neige' ? layerValues(layer, day) : null;
  const autre = lv ? sampleGrid(lv.v, lng, lat) : null;
  const altCase = sampleGrid(G?.altitude_m, lng, lat);
  let alt = null;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`);
    alt = (await r.json()).elevation?.[0];
  } catch (_) { /* hors ligne */ }
  const lbl = layer === 'iso' ? 'Isotherme 0 °C' : layer === 'f24' ? 'Fraîche 24 h' : layer === 'f72' ? 'Fraîche 72 h' : 'Fraîche 7 j';
  pop.setHTML(`<div class="pop"><h4>Point touché</h4>
    <div>Altitude réelle : <b>${alt == null ? NA : Math.round(alt) + ' m'}</b></div>
    <div>Neige au sol (modèle, ${$('#day-label').textContent.toLowerCase()}) : <b>${neige === undefined ? 'hors zone' : cm(neige)}</b></div>
    ${lv ? `<div>${lbl} : <b>${autre == null ? NA : layer === 'iso' ? Math.round(autre) + ' m' : cm(autre)}</b></div>` : ''}
    <div class="muted">Le modèle calcule la neige pour une case d'environ 10 km, à une altitude moyenne de ${altCase == null ? NA : Math.round(altCase) + ' m'}. Il ne voit pas le relief fin.</div></div>`);
}

function initMap() {
  if (state.map || typeof maplibregl === 'undefined') { if (typeof maplibregl === 'undefined') setTimeout(initMap, 300); return; }
  const dark = document.documentElement.dataset.theme === 'dark';
  state.mapDark = dark;
  let m;
  try {
    m = new maplibregl.Map({
    container: 'map', style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`,
    bounds: [[-1.9, 42.15], [3.3, 43.25]], fitBoundsOptions: { padding: { top: 70, bottom: 150, left: 10, right: 10 } },
    maxBounds: [[-6, 40.5], [7, 45]], attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    });
  } catch (err) {
    $('#map').innerHTML = `<div class="card" style="margin:90px 14px">La carte n'a pas pu s'afficher (affichage 3D/WebGL indisponible). Ferme puis rouvre l'app.</div>`;
    console.error(err);
    return;
  }
  m.touchZoomRotate.disableRotation();
  state.map = m;
  // « style.load » : dès que le style est prêt, sans attendre toutes les tuiles (plus rapide en 4G)
  m.once('style.load', () => {
    const firstSym = m.getStyle().layers.find((l) => l.type === 'symbol');
    state.labelLayer = firstSym?.id;
    m.addSource('dem', { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 12,
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], attribution: 'Relief : Mapzen/AWS Terrain Tiles' });
    m.addLayer({ id: 'hill', type: 'hillshade', source: 'dem', paint: {
      'hillshade-exaggeration': dark ? 0.8 : 0.6, 'hillshade-shadow-color': dark ? '#000000' : '#3d4152',
      'hillshade-highlight-color': dark ? '#6b7290' : '#ffffff', 'hillshade-accent-color': dark ? '#000' : '#5a5f73' } }, state.labelLayer);
    state.mapReady = true;
    for (const f of [refreshOverlay, refreshSat, refreshMarkers]) { try { f(); } catch (err) { console.error('carte', f.name, err); } }
  });
  m.on('click', onMapTap);
}

function wireMapUI() {
  $('#btn-layers').addEventListener('click', () => {
    const p = $('#layers'); p.hidden = !p.hidden; $('#btn-layers').setAttribute('aria-expanded', String(!p.hidden));
  });
  document.querySelectorAll('input[name=lyr]').forEach((r) => {
    r.checked = r.value === prefs.layer;
    r.addEventListener('change', () => { prefs.layer = r.value; savePrefs(); refreshOverlay(); });
  });
  $('#chk-sat').checked = prefs.sat;
  $('#chk-sat').addEventListener('change', (e) => { prefs.sat = e.target.checked; savePrefs(); refreshSat(); });
  $('#chk-st').checked = prefs.st;
  $('#chk-st').addEventListener('change', (e) => { prefs.st = e.target.checked; savePrefs(); refreshMarkers(); });
  $('#day').addEventListener('input', refreshOverlay);
}

/* ------------------------------------------------------------ Réglages */
function renderSettings() {
  const L = state.latest; if (!L) return;
  const sel = $('#set-fav');
  sel.innerHTML = L.stations.map((s) => `<option value="${s.id}" ${s.id === prefs.fav ? 'selected' : ''}>${esc(s.nom)}</option>`).join('');
  $('#set-theme').value = prefs.theme;
  const S = L.seuils || {};
  $('#rules').innerHTML = `<ol>
    <li>Saint-Lary s'il y a au moins ${S.haut_cm} cm en haut et ${S.bas_cm} cm en bas, sans neige soupe.</li>
    <li>Sinon Piau-Engaly, si la neige y est meilleure et pas soupe.</li>
    <li>Sinon n'importe quelle autre station des Pyrénées (France, Espagne, Andorre), si elle a au moins ${S.nettement_mieux_cm} cm de plus en haut et pas de neige soupe. Si plusieurs le font, celle qui a la meilleure note.</li>
    <li>Sinon la moins mauvaise de toutes les stations.</li></ol>
    <p>Les ${L.reco?.nb_stations ?? NA} stations sont notées chaque jour et classées sur l'accueil. La distance affichée est à vol d'oiseau depuis Saint-Lary, ce n'est pas un temps de route.</p>
    <p>La neige est considérée comme soupe s'il pleut en haut (au moins ${S.soupe_pluie_haut_mm} mm) ou en bas (au moins ${S.soupe_pluie_bas_mm} mm), s'il fait au moins +${S.soupe_tmax_haut_c ?? 2} °C au sommet, ou si l'isotherme 0 °C passe ${S.soupe_iso_marge_m} m au-dessus du sommet avec une température positive en haut.</p>
    <p>Le meilleur créneau est le jour et la station, parmi toutes, qui cumule le plus de neige au sol et de neige tombée les deux jours d'avant. Un redoux ou des rafales de plus de 70 km/h font baisser la note du jour.</p>
    <p class="muted">Il n'existe pas d'échelle officielle du bon enneigement. On compte en général une trentaine de centimètres au sol pour skier sans toucher. Le calcul se fait sur la neige modélisée, car l'app ne connaît pas l'ouverture des pistes.</p>`;
  const src = L.sources || {};
  $('#sources').innerHTML = Object.values(src).map((s) => `<div class="src"><b>${esc(s.nom)}</b><br>
    ${s.maj ? 'Mis à jour le ' + fmtDateTime(s.maj) : 'Mise à jour : ' + NA}${s.ok === false ? '. <span style="color:var(--bad)">La dernière tentative a échoué.</span>' : ''}
    ${s.note ? `<br><span class="muted">${esc(s.note)}</span>` : ''}</div>`).join('') +
    `<div class="src muted">Fond de carte © OpenFreeMap / OpenStreetMap · Relief : Terrain Tiles (AWS) · Satellite : NASA GIBS.</div>`;
}
$('#set-fav').addEventListener('change', (e) => { prefs.fav = e.target.value; savePrefs(); render(); });
$('#set-theme').addEventListener('change', (e) => { prefs.theme = e.target.value; savePrefs(); applyTheme(); render(); });
$('#btn-refresh').addEventListener('click', () => loadAll());

/* ------------------------------------------------------------ Démarrage */
wireMapUI();
route();
loadAll();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.latest && Date.now() - new Date(state.latest.maj) > 3600e3) loadAll(); });
