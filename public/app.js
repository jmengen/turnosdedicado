'use strict';

/* =========================================================
   Turnos ESA — vista tipo Google Calendar + edición tipo Excel
   ========================================================= */

// ---------- Configuración ----------
const MIN = new Date(2026, 11, 1);   // 1 dic 2026
const MAX = new Date(2027, 11, 31);  // 31 dic 2027
const MONTH_NAMES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const SHORT_M = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const WD_LONG = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const WD_SHORT = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá'];
const WD_HEAD = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
// Colores estilo Google Calendar: [fondo, texto]
const PALETTE = [
  ['#039be5', '#fff'], ['#33b679', '#fff'], ['#f4511e', '#fff'], ['#8e24aa', '#fff'],
  ['#f6bf26', '#202124'], ['#e67c73', '#fff'], ['#3f51b5', '#fff'], ['#0b8043', '#fff'],
  ['#d50000', '#fff'], ['#7986cb', '#fff'], ['#616161', '#fff'], ['#795548', '#fff'],
];

// Bloques del Excel: D-G mañana, H-I intermedio, J-M tarde, N-P noche, Q GC, R-X licencias
const GROUPS = [
  { key: 'm', title: 'MAÑANA', label: 'Mañana', letter: 'M', n: 4, sub: ['', 'CONSOLA', null, ''], slot: ['', 'Consola', 'Consola', ''], mergeWeekend: true },
  { key: 'i', title: 'INTERMEDIO', label: 'Intermedio', letter: 'I', n: 2, sub: ['', ''], slot: ['', ''], mergeWeekend: true },
  { key: 't', title: 'TARDE', label: 'Tarde', letter: 'T', n: 4, sub: ['', 'CONSOLA', null, ''], slot: ['', 'Consola', 'Consola', ''], mergeWeekend: true },
  { key: 'n', title: 'NOCHE', label: 'Noche', letter: 'N', n: 3, sub: ['', '', 'IP'], slot: ['', '', 'IP'] },
  { key: 'gc', title: 'GC', label: 'GC', letter: 'G', n: 1, sub: [''], slot: [''], single: true },
  { key: 'lic', title: 'LICENCIAS', label: 'Licencia', letter: 'L', n: 7, sub: ['', '', '', '', '', '', ''], slot: [] },
  { key: 'nota', title: 'OBS.', label: 'Obs.', n: 1, sub: [''], single: true, text: true },
];
const WORK = ['m', 'i', 't', 'n', 'gc']; // cuentan como día trabajado
const COLS = [];
GROUPS.forEach((g) => { for (let i = 0; i < g.n; i++) COLS.push({ g, i, first: i === 0 }); });
const G = Object.fromEntries(GROUPS.map((g) => [g.key, g]));

// ---------- Estado ----------
const S = {
  data: { people: [], days: {} },
  savedCanon: '',
  version: 0,
  meta: {},
  storeConfigured: true,
  editing: false,
  view: 'sheet',
  cursor: clampDate(new Date()),
  hl: localStorage.getItem('turnos_hl') || null, // persona resaltada
  compactPref: localStorage.getItem('turnos_compact'), // '1' / '0' / null (automático)
};
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => keyOf(a) === keyOf(b);
const inRange = (d) => d >= MIN && d <= MAX;
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;
const daysIn = (y, m0) => new Date(y, m0 + 1, 0).getDate();
const narrowMQ = matchMedia('(max-width: 720px)');
const isCompact = () => !S.editing && narrowMQ.matches && S.compactPref !== '0';
function clampDate(d) { d = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return d < MIN ? new Date(MIN) : d > MAX ? new Date(MAX) : d; }

// ---------- Datos ----------
function emptyDay() { return { m: ['', '', '', ''], i: ['', ''], t: ['', '', '', ''], n: ['', '', ''], gc: '', lic: ['', '', '', '', '', '', ''] }; }
function getDay(k) { return S.data.days[k] || emptyDay(); }
function ensureDay(k) {
  const d = (S.data.days[k] ||= emptyDay());
  for (const g of GROUPS) {
    if (g.single) { if (typeof d[g.key] !== 'string') d[g.key] = d[g.key] || ''; }
    else if (!Array.isArray(d[g.key])) d[g.key] = Array(g.n).fill('');
  }
  return d;
}
const getVal = (d, col) => (col.g.single ? d[col.g.key] : (d[col.g.key] || [])[col.i]) || '';
function setVal(d, col, v) { if (col.g.single) d[col.g.key] = v; else d[col.g.key][col.i] = v; }

// Forma canónica (igual a la que guarda el servidor) para detectar cambios reales
function canon(data) {
  const days = {};
  for (const k of Object.keys(data.days).sort()) {
    const d = data.days[k];
    const r = {};
    for (const g of GROUPS) {
      if (g.text) continue;
      r[g.key] = g.single ? (d[g.key] || '') : Array.from({ length: g.n }, (_, i) => (d[g.key] || [])[i] || '');
    }
    const has = [...r.m, ...r.i, ...r.t, ...r.n, ...r.lic, r.gc].some(Boolean);
    if (d.fer) r.fer = true;
    if (d.nota) r.nota = d.nota;
    if (has || r.fer || r.nota) days[k] = r;
  }
  return JSON.stringify({ people: data.people, days });
}
const isDirty = () => S.editing && canon(S.data) !== S.savedCanon;

// Lista [{g, code, slot, i}] de lo asignado en un día (fines de semana: sólo la celda combinada)
function entries(k) {
  const d = S.data.days[k]; if (!d) return [];
  const we = isWeekend(fromKey(k));
  const out = [];
  for (const g of GROUPS) {
    if (g.text) continue;
    const vals = g.single ? [d[g.key]] : (d[g.key] || []);
    vals.forEach((code, i) => {
      if (!code) return;
      if (we && g.mergeWeekend && i > 0) return;
      out.push({ g, code, slot: we && g.mergeWeekend ? '' : (g.slot[i] || ''), i });
    });
  }
  return out;
}

function personColor(code) {
  const idx = S.data.people.findIndex((p) => p.code === code);
  return idx >= 0 ? PALETTE[idx % PALETTE.length] : ['#9aa0a6', '#fff'];
}
const pStyle = (code) => { const [bg, fg] = personColor(code); return `--pc:${bg};--pt:${fg}`; };
const chip = (code) => `<span class="p" style="${pStyle(code)}">${esc(code)}</span>`;
const personName = (code) => S.data.people.find((p) => p.code === code)?.name || '';

// ---------- Estadísticas ----------
function statsFor(from, to) {
  const res = {};
  const get = (c) => (res[c] ||= { days: 0, m: 0, i: 0, t: 0, n: 0, gc: 0, lic: 0, we: 0, fer: 0 });
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    const k = keyOf(d); const day = S.data.days[k]; if (!day) continue;
    const worked = new Set();
    for (const e of entries(k)) {
      get(e.code)[e.g.key]++;
      if (WORK.includes(e.g.key)) worked.add(e.code);
    }
    worked.forEach((c) => { const x = get(c); x.days++; if (isWeekend(d)) x.we++; if (day.fer) x.fer++; });
  }
  // licencias contadas por día (no por celda)
  for (const c of Object.keys(res)) res[c].lic = 0;
  for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
    const day = S.data.days[keyOf(d)]; if (!day) continue;
    new Set((day.lic || []).filter(Boolean)).forEach((c) => get(c).lic++);
  }
  return res;
}
function allCodes(extra) {
  const codes = S.data.people.map((p) => p.code);
  Object.keys(extra || {}).forEach((c) => { if (!codes.includes(c)) codes.push(c); });
  return codes;
}

// ---------- Sesión ----------
const tokenKey = 'turnos_token';
const token = () => localStorage.getItem(tokenKey);
function tokenValid() {
  const t = token(); if (!t) return false;
  try { return JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).exp > Date.now(); } catch { return false; }
}

// ---------- Red ----------
function applyServer(j) {
  S.storeConfigured = j.storeConfigured !== false;
  S.version = j.version || 0;
  S.data = { people: j.people || [], days: j.days || {} };
  S.savedCanon = canon(S.data);
  S.meta = { updatedAt: j.updatedAt, updatedBy: j.updatedBy };
}
async function load() {
  const r = await fetch('/api/data', { cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo cargar');
  applyServer(await r.json());
}

async function save(force) {
  if (!isDirty() && !force) { toast('No hay cambios para guardar'); return true; }
  const btn = $('btnSave'); btn.disabled = true;
  try {
    const body = JSON.parse(canon(S.data));
    const r = await fetch('/api/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ ...body, baseVersion: S.version, force: !!force }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 409) {
      const when = j.updatedAt ? new Date(j.updatedAt).toLocaleString('es') : '';
      if (confirm(`Otra persona guardó cambios (${when}) mientras editabas.\n\nAceptar: guardar TU versión encima.\nCancelar: no guardar todavía.`)) return save(true);
      return false;
    }
    if (r.status === 401) { localStorage.removeItem(tokenKey); toast(j.error || 'Sesión vencida', true); openLogin(); return false; }
    if (!r.ok) { toast(j.error || 'No se pudo guardar', true); return false; }
    S.version = j.version;
    if (S.gen) { S.gen = null; renderMain(); }
    S.savedCanon = canon(S.data);
    S.meta = { updatedAt: j.updatedAt, updatedBy: 'vos' };
    toast('Guardado ✔  Ya se ve actualizado para todos');
    renderSide();
    return true;
  } catch {
    toast('Sin conexión: no se guardó', true); return false;
  } finally { updateDirty(); }
}

// Refresco automático para quienes están mirando
setInterval(async () => {
  if (document.hidden || isDirty()) return;
  try {
    const r = await fetch('/api/data', { cache: 'no-store' }); const j = await r.json();
    if ((j.version || 0) !== S.version && !isDirty()) {
      const y = scrollY; applyServer(j); render(); scrollTo(0, y); toast('Turnos actualizados');
    }
  } catch { /* sin conexión */ }
}, 60000);

// ---------- Render general ----------
function render() {
  document.body.classList.toggle('editing', S.editing);
  $('views').hidden = S.editing;
  $('btnEdit').hidden = S.editing;
  $('btnSave').hidden = $('btnDone').hidden = $('btnPeople').hidden = $('btnGen').hidden = !S.editing;
  $('views').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.view));
  $('codes').innerHTML = S.data.people.map((p) => `<option value="${esc(p.code)}">${esc(p.name)}</option>`).join('');
  $('label').textContent = labelText();
  renderSide();
  renderMain();
  updateDirty();
}
function renderMain() {
  const main = $('main');
  if (S.editing || S.view !== 'stats') renderSheet(main);
  else renderStats(main);
  renderTabs();
}
function renderTabs() {
  const t = $('mtabs');
  const stats = !S.editing && S.view === 'stats';
  let h = '';
  for (let i = 0; i < 13; i++) {
    const d = new Date(2026, 11 + i, 1);
    const on = !stats && d.getFullYear() === S.cursor.getFullYear() && d.getMonth() === S.cursor.getMonth();
    h += `<button data-tab="${keyOf(d)}"${on ? ' class="on"' : ''}>${SHORT_M[d.getMonth()]}${d.getFullYear() === 2026 ? ' 2026' : ''}</button>`;
  }
  if (!S.editing) h += `<button data-view="stats" class="mob${stats ? ' on' : ''}">Resumen</button>`;
  t.innerHTML = h;
  const on = t.querySelector('.on');
  if (on) t.scrollLeft = on.offsetLeft - t.clientWidth / 2 + on.offsetWidth / 2;
}
function applyHighlight() {
  localStorage.setItem('turnos_hl', S.hl || '');
  document.body.classList.toggle('hl', !!S.hl);
  document.querySelectorAll('.sheet td.c, .sheet .cc').forEach((el) => el.classList.toggle('hit', !!S.hl && el.dataset.v === S.hl));
  $('people').querySelectorAll('.person').forEach((el) => el.classList.toggle('on', el.dataset.code === S.hl));
  $('btnAll').hidden = !S.hl;
}

function labelText() {
  const c = S.cursor;
  if (!S.editing && S.view === 'stats') return 'Resumen 2027';
  return `${MONTH_NAMES[c.getMonth()]} ${c.getFullYear()}`;
}

function updateDirty() {
  const d = isDirty();
  $('dirty').hidden = !d;
  $('btnSave').disabled = !d;
}

function renderSide() {
  const c = S.cursor, y = c.getFullYear(), m = c.getMonth();

  // personal: tocar para resaltar sus turnos en la planilla
  $('people').innerHTML = S.data.people.map((p) => `<div class="person${S.hl === p.code ? ' on' : ''}" data-code="${esc(p.code)}" style="${pStyle(p.code)}">
    <span class="box"><svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></span>
    <span class="nm">${esc(p.code)}${p.name ? ` <small>· ${esc(p.name)}</small>` : ''}</span></div>`).join('');
  $('btnAll').hidden = !S.hl;

  // días trabajados del mes
  const st = statsFor(new Date(y, m, 1), new Date(y, m, daysIn(y, m)));
  const codes = allCodes(st).filter((x) => st[x]);
  const max = Math.max(1, ...codes.map((x) => st[x].days));
  $('sideMonth').textContent = SHORT_M[m].toLowerCase();
  $('sideStats').innerHTML = codes.length ? codes.map((x) => `<div class="srow" style="${pStyle(x)}" title="${st[x].days} días trabajados${st[x].lic ? ` · ${st[x].lic} de licencia` : ''}">
      ${chip(x)}<span class="bar"><i style="width:${(st[x].days / max) * 100}%"></i></span><b>${st[x].days}</b></div>`).join('')
    : '<div class="muted">Sin turnos cargados</div>';


  let s = S.meta?.updatedAt ? 'Actualizado ' + new Date(S.meta.updatedAt).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : 'Vista pública';
  if (S.editing) s = 'Modo edición · ' + s;
  if (!S.storeConfigured) s += ' · ⚠ base de datos sin conectar (no se puede guardar)';
  $('status').textContent = s;
  $('btnLogout').hidden = !tokenValid();
}

// ---------- Vista Resumen ----------
function renderStats(main) {
  const months = [{ y: 2026, m: 11 }].concat(Array.from({ length: 12 }, (_, i) => ({ y: 2027, m: i })));
  const per = months.map(({ y, m }) => statsFor(new Date(y, m, 1), new Date(y, m, daysIn(y, m))));
  const year = statsFor(new Date(2027, 0, 1), new Date(2027, 11, 31));
  const codes = allCodes(Object.assign({}, year, ...per)).filter((c) => per.some((p) => p[c]) || year[c]);
  const cur = S.cursor;
  let h = `<div class="stats"><h3>Días trabajados por persona</h3><p class="muted">Cuenta los días en que la persona figura en Mañana, Intermedio, Tarde, Noche o GC. Se actualiza solo al cargar turnos.</p>
    <table><tr><th>Persona</th>${months.map(({ y, m }) => `<th>${SHORT_M[m]}${y === 2026 ? ' 26' : ''}</th>`).join('')}<th class="tot">Total 2027</th></tr>`;
  for (const c of codes) {
    h += `<tr><td>${chip(c)} ${esc(personName(c))}</td>${per.map((p) => `<td>${p[c]?.days || ''}</td>`).join('')}<td class="tot">${year[c]?.days || 0}</td></tr>`;
  }
  h += '</table>';
  const cy = cur.getFullYear(), cm = cur.getMonth();
  const sel = statsFor(new Date(cy, cm, 1), new Date(cy, cm, daysIn(cy, cm)));
  const row = (c, x) => `<tr><td>${chip(c)} ${esc(personName(c))}</td><td>${x.m}</td><td>${x.i}</td><td>${x.t}</td><td>${x.n}</td><td>${x.gc}</td><td class="tot">${x.days}</td><td>${x.we}</td><td>${x.fer}</td><td>${x.lic}</td></tr>`;
  const head = '<tr><th>Persona</th><th>Mañana</th><th>Interm.</th><th>Tarde</th><th>Noche</th><th>GC</th><th class="tot">Días trab.</th><th>Fines de sem.</th><th>Feriados</th><th>Licencia</th></tr>';
  h += `<h3>Detalle de ${MONTH_NAMES[cm].toLowerCase()} ${cy}</h3><p class="muted">Usá las flechas de arriba para cambiar de mes.</p><table>${head}${codes.filter((c) => sel[c]).map((c) => row(c, sel[c])).join('') || '<tr><td colspan="10">Sin turnos cargados</td></tr>'}</table>`;
  h += `<h3>Total año 2027</h3><table>${head}${codes.filter((c) => year[c]).map((c) => row(c, year[c])).join('') || '<tr><td colspan="10">Sin turnos cargados</td></tr>'}</table></div>`;
  main.innerHTML = h;
}

// ---------- Planilla tipo Excel (modo edición) ----------
function compactSwitch(compact) {
  return `<span class="vsw narrow-only"><button data-compact="1"${compact ? ' class="on"' : ''}>Compacta</button><button data-compact="0"${compact ? '' : ' class="on"'}>Completa</button></span>`;
}

// Vista para celular: una columna por bloque (como el Excel pero sin celdas vacías)
function renderCompact(main) {
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth(), today = new Date();
  const nd = daysIn(y, m);
  const keys = Array.from({ length: nd }, (_, i) => keyOf(new Date(y, m, i + 1)));
  const used = (g) => keys.some((k) => entries(k).some((e) => e.g.key === g));
  const groups = GROUPS.filter((g) => !g.text && (['m', 'i', 't', 'n'].includes(g.key) || used(g.key)));
  const short = { m: 'MAÑANA', i: 'INTERM.', t: 'TARDE', n: 'NOCHE', gc: 'GC', lic: 'LIC.' };
  let h = `<div class="sheetwrap"><h2 class="mtitle">${MONTH_NAMES[m].toUpperCase()} ${y}${compactSwitch(true)}</h2>
    <div class="scroll compact"><table class="sheet compact"><thead><tr><th class="day">DÍA</th>${groups.map((g) => `<th class="g">${short[g.key]}</th>`).join('')}</tr></thead><tbody>`;
  for (const k of keys) {
    const d = fromKey(k), day = S.data.days[k] || {}, we = isWeekend(d);
    const cl = [we ? 'we' : '', day.fer ? 'fer' : '', sameDay(d, today) ? 'today' : ''].filter(Boolean).join(' ');
    const es = entries(k);
    h += `<tr data-k="${k}"${cl ? ` class="${cl}"` : ''}><td class="day"><small>${WD_SHORT[d.getDay()]}</small>${d.getDate()}</td>`;
    for (const g of groups) {
      const list = es.filter((e) => e.g === g);
      h += `<td class="g cg">${list.map((e) => `<span class="cc" data-v="${esc(e.code)}" style="${pStyle(e.code)}"${e.slot ? ` title="${e.slot}"` : ''}>${esc(e.code)}${e.slot === 'Consola' ? '<sup>c</sup>' : e.slot === 'IP' ? '<sup>ip</sup>' : ''}</span>`).join('')}</td>`;
    }
    h += '</tr>';
    if (day.nota) h += `<tr class="nrow"><td></td><td colspan="${groups.length}">${esc(day.nota)}</td></tr>`;
  }
  h += `</tbody></table></div><p class="cnote">c = consola · ip = IP${day0Fer(keys) ? ' · rosa = feriado' : ''}</p><div class="msum"></div></div>`;
  main.innerHTML = h;
  renderMonthSummary();
  applyHighlight();
}
const day0Fer = (keys) => keys.some((k) => S.data.days[k]?.fer);

function renderSheet(main) {
  if (isCompact()) return renderCompact(main);
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth(), today = new Date();
  const ed = S.editing;
  let h = `<div class="sheetwrap${ed ? ' ed' : ''}">${ed ? genBanner() : ''}<div class="help"${ed && !S.gen ? '' : ' hidden'}>Escribí las iniciales en cada casilla (<b>Enter</b>, <b>Tab</b> o <b>flechas</b> para moverte). Podés <b>pegar</b> bloques copiados del Excel.
    Tocá el <b>día</b> para marcarlo feriado. Guardá con 💾<span class="wide-only"> o <b>Ctrl+S</b></span>.</div>
    <h2 class="mtitle">${MONTH_NAMES[m].toUpperCase()} ${y}${ed ? '' : compactSwitch(false)}</h2><div class="scroll"><table class="sheet${ed ? ' editable' : ''}">`;
  // encabezado igual al Excel
  let r1 = '<tr><th class="day" rowspan="2">DÍA</th>', r2 = '<tr>';
  for (const g of GROUPS) {
    if (g.single) { r1 += `<th class="g" rowspan="2">${g.title}</th>`; continue; }
    r1 += `<th class="g" colspan="${g.n}">${g.title}</th>`;
    g.sub.forEach((s, i) => { if (s !== null) r2 += `<th${i === 0 ? ' class="g"' : ''}${s === 'CONSOLA' ? ' colspan="2"' : ''}>${s}</th>`; });
  }
  h += `<thead>${r1}</tr>${r2}</tr></thead><tbody>`;
  for (let dn = 1; dn <= daysIn(y, m); dn++) {
    const d = new Date(y, m, dn), k = keyOf(d), day = getDay(k), we = isWeekend(d);
    if (!inRange(d)) continue;
    const cl = [we ? 'we' : '', day.fer ? 'fer' : '', sameDay(d, today) ? 'today' : ''].filter(Boolean).join(' ');
    h += `<tr data-k="${k}"${cl ? ` class="${cl}"` : ''}><td class="day"${ed ? ' title="Tocá para marcar/desmarcar feriado"' : day.fer ? ' title="Feriado"' : ''}><small>${WD_SHORT[d.getDay()]}</small>${dn}</td>`;
    COLS.forEach((col, ci) => {
      const merged = we && col.g.mergeWeekend;
      if (merged && !col.first) return;
      const span = merged ? col.g.n : 1;
      const v = getVal(day, col);
      const isGen = S.gen && S.gen.cells.has(`${k}|${col.g.key}|${col.i}`);
      const tcl = ['c', col.first ? 'g' : '', col.g.text ? 'nota' : '', v && !col.g.text ? 'has' : '', isGen ? 'gen' : ''].filter(Boolean).join(' ');
      h += `<td class="${tcl}"${span > 1 ? ` colspan="${span}"` : ''} data-v="${esc(v)}"${v && !col.g.text ? ` style="${pStyle(v)}"` : ''}>`;
      if (!ed) { h += `<span>${esc(v)}</span></td>`; return; }
      h += `<input data-r="${dn}" data-c="${ci}" data-span="${span}" value="${esc(v)}"${col.g.text ? ' maxlength="200"' : ' maxlength="12" list="codes"'} autocomplete="off" spellcheck="false" aria-label="${k} ${col.g.label}"></td>`;
    });
    h += '</tr>';
  }
  h += '</tbody></table></div><div class="msum"></div></div>';
  main.innerHTML = h;
  renderMonthSummary();
  if (ed) wireSheet(main.querySelector('table.sheet'));
  applyHighlight();
}

// Resumen del mes debajo de la planilla: días trabajados por persona
function renderMonthSummary() {
  const box = document.querySelector('.msum'); if (!box) return;
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth();
  const st = statsFor(new Date(y, m, 1), new Date(y, m, daysIn(y, m)));
  const codes = allCodes(st).filter((c) => st[c]);
  if (!codes.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3>Días trabajados en ${MONTH_NAMES[m].toLowerCase()} ${y}</h3><table><tr><th>Persona</th><th>Mañana</th><th>Interm.</th><th>Tarde</th><th>Noche</th><th>GC</th><th class="tot">Días trab.</th><th>Fines de sem.</th><th>Feriados</th><th>Licencia</th></tr>` +
    codes.map((c) => { const x = st[c]; return `<tr><td>${chip(c)} ${esc(personName(c))}</td><td>${x.m}</td><td>${x.i}</td><td>${x.t}</td><td>${x.n}</td><td>${x.gc}</td><td class="tot">${x.days}</td><td>${x.we}</td><td>${x.fer}</td><td>${x.lic}</td></tr>`; }).join('') + '</table>';
}

function wireSheet(table) {
  const grid = {};
  table.querySelectorAll('input').forEach((inp) => {
    const r = +inp.dataset.r, c = +inp.dataset.c, s = +inp.dataset.span;
    for (let k = 0; k < s; k++) (grid[r] ||= [])[c + k] = inp;
  });
  const rows = Object.keys(grid).map(Number);
  const at = (r, c) => (grid[r] && grid[r][c]) || null;
  const go = (inp) => { if (inp) { inp.focus(); inp.select(); } };

  let justFocused = null;
  table.addEventListener('focusin', (e) => { if (e.target.tagName === 'INPUT') { e.target.select(); justFocused = e.target; } });
  table.addEventListener('mouseup', (e) => { if (e.target === justFocused) e.preventDefault(); justFocused = null; });
  table.addEventListener('input', (e) => { if (e.target.tagName === 'INPUT') commit(e.target); });
  table.addEventListener('keydown', (e) => {
    const inp = e.target; if (inp.tagName !== 'INPUT') return;
    const r = +inp.dataset.r, c = +inp.dataset.c, s = +inp.dataset.span;
    const isText = inp.closest('td').classList.contains('nota');
    const allSel = inp.selectionStart === 0 && inp.selectionEnd === inp.value.length;
    const atStart = inp.selectionStart === 0 && inp.selectionEnd === 0;
    const atEnd = inp.selectionStart === inp.value.length;
    switch (e.key) {
      case 'Enter': e.preventDefault(); go(at(e.shiftKey ? r - 1 : r + 1, c)); break;
      case 'ArrowDown': e.preventDefault(); go(at(r + 1, c)); break;
      case 'ArrowUp': e.preventDefault(); go(at(r - 1, c)); break;
      case 'ArrowRight': if (!isText || atEnd || allSel) { e.preventDefault(); go(at(r, c + s)); } break;
      case 'ArrowLeft': if (!isText || atStart || allSel) { e.preventDefault(); go(at(r, c - 1)); } break;
      case 'Escape': inp.value = inp.defaultValue; commit(inp); inp.select(); break;
      case 'Delete': if (!isText || allSel) { e.preventDefault(); inp.value = ''; commit(inp); } break;
    }
  });
  table.addEventListener('paste', (e) => {
    const inp = e.target; if (inp.tagName !== 'INPUT') return;
    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // pegado de un solo valor: normal
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    const r0 = +inp.dataset.r, c0 = +inp.dataset.c;
    let n = 0;
    lines.forEach((cells, i) => {
      const r = rows[rows.indexOf(r0) + i]; if (r === undefined) return;
      cells.forEach((v, j) => {
        const t = at(r, c0 + j);
        if (t && +t.dataset.c === c0 + j) { t.value = v.trim(); commit(t); n++; }
      });
    });
    toast(`Pegadas ${lines.length} fila(s)`);
  });
  table.addEventListener('click', (e) => {
    const td = e.target.closest('td.day'); if (!td || td.closest('thead')) return;
    const tr = td.parentElement, d = ensureDay(tr.dataset.k);
    if (d.fer) delete d.fer; else d.fer = true;
    tr.classList.toggle('fer', !!d.fer);
    updateDirty(); debounceSide();
  });
}

function commit(inp) {
  const td = inp.closest('td');
  const isText = td.classList.contains('nota');
  let v = isText ? inp.value.slice(0, 200) : inp.value.toUpperCase().replace(/[^A-Z0-9ÑÁÉÍÓÚÜ .\/+-]/g, '').slice(0, 12);
  if (!isText && inp.value !== v) inp.value = v;
  v = v.trim();
  const k = td.parentElement.dataset.k, col = COLS[+inp.dataset.c];
  setVal(ensureDay(k), col, v);
  td.dataset.v = v;
  if (S.hl) td.classList.toggle('hit', v === S.hl);
  if (!isText) {
    td.classList.toggle('has', !!v);
    if (v) td.setAttribute('style', pStyle(v)); else td.removeAttribute('style');
  }
  updateDirty(); debounceSide();
}
let sideT; function debounceSide() { clearTimeout(sideT); sideT = setTimeout(() => { renderSide(); renderMonthSummary(); }, 250); }

// ---------- Modo edición ----------
async function startEdit(focusKey) {
  if (!tokenValid()) { S.pendingEdit = focusKey || true; return openLogin(); }
  try { if (!isDirty()) await load(); } catch { /* sigue con lo que hay */ }
  S.editing = true; S.view = 'sheet'; closeMenu(); render(); scrollTo(0, 0);
  if (typeof focusKey === 'string') {
    const inp = document.querySelector(`tr[data-k="${focusKey}"] input`);
    if (inp) { inp.scrollIntoView({ block: 'center' }); inp.focus(); }
  }
}
async function stopEdit() {
  if (isDirty()) {
    if (confirm('Tenés cambios sin guardar.\n\nAceptar: guardar y salir.\nCancelar: seguir editando.')) { if (!(await save(false))) return; }
    else return;
  }
  S.editing = false; render();
}
$('btnEdit').onclick = () => startEdit();
$('btnDone').onclick = stopEdit;
$('btnSave').onclick = () => save(false);
$('btnLogout').onclick = async () => {
  if (isDirty() && !confirm('Hay cambios sin guardar que se van a perder. ¿Cerrar sesión igual?')) return;
  localStorage.removeItem(tokenKey); S.editing = false;
  try { await load(); } catch {}
  render(); toast('Sesión cerrada');
};

// ---------- Login ----------
function openLogin() { $('lErr').textContent = ''; $('loginDlg').showModal(); $('lUser').focus(); }
$('lCancel').onclick = () => { S.pendingEdit = null; $('loginDlg').close(); };
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = 'Verificando…';
  try {
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: $('lUser').value, password: $('lPass').value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $('lErr').textContent = j.error || 'No se pudo iniciar sesión'; return; }
    localStorage.setItem(tokenKey, j.token);
    $('lPass').value = ''; $('loginDlg').close();
    const p = S.pendingEdit; S.pendingEdit = null;
    if (S.editing) { updateDirty(); renderSide(); toast('Sesión iniciada. Ya podés guardar.'); }
    else startEdit(typeof p === 'string' ? p : undefined);
  } catch { $('lErr').textContent = 'Sin conexión'; }
});


// ---------- Generador automático ----------
const fmtD = (d) => `${d.getDate()} ${SHORT_M[d.getMonth()].toLowerCase()}`;
$('btnGen').onclick = () => {
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth();
  $('gFrom').value = keyOf(new Date(y, m, 1));
  $('gTo').value = keyOf(new Date(y, m, daysIn(y, m)));
  $('gErr').textContent = '';
  $('genDlg').showModal();
};
$('gCancel').onclick = () => $('genDlg').close();
$('genForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const from = fromKey($('gFrom').value), to = fromKey($('gTo').value);
  if (!$('gFrom').value || !$('gTo').value || to < from) { $('gErr').textContent = 'Revisá las fechas.'; return; }
  if (from < MIN || to > MAX) { $('gErr').textContent = 'Sólo entre el 1 dic 2026 y el 31 dic 2027.'; return; }
  if ((to - from) / 864e5 > 62) { $('gErr').textContent = 'Generá hasta 2 meses por vez.'; return; }
  $('genDlg').close();
  if (S.gen) restoreGen();
  runGen({ from, to, nightLen: +$('gNights').value, extra: +$('gExtra').value, replace: $('gReplace').checked });
});

function restoreGen() { S.data.days = S.gen.snapshot; S.gen = null; }

function runGen(opts) {
  toast('Generando turnos…');
  setTimeout(() => {
    const snapshot = JSON.parse(JSON.stringify(S.data.days));
    // si se pidió rehacer: se vacían mañana, tarde y noche del rango
    if (opts.replace) {
      for (let d = new Date(opts.from); d <= opts.to; d = addDays(d, 1)) {
        const day = S.data.days[keyOf(d)]; if (!day) continue;
        day.m = ['', '', '', '']; day.t = ['', '', '', '']; day.n = ['', '', ''];
      }
    }
    const seed = Math.floor(Math.random() * 1e9) + 1;
    let res;
    try { res = TurnosGen.generate({ days: S.data.days, people: S.data.people, from: opts.from, to: opts.to, nightLen: opts.nightLen, extra: opts.extra, seed }); }
    catch (err) { S.data.days = snapshot; toast('No se pudo generar: ' + err.message, true); return; }
    if (res.error) { S.data.days = snapshot; toast(res.error, true); return; }
    const cells = new Set();
    const put = (k, g, codes) => {
      const d = ensureDay(k);
      const we = isWeekend(fromKey(k));
      const order = g === 'n' ? [0, 1] : we ? [0] : [1, 2, 0, 3]; // primero las de consola
      for (const c of codes) {
        const i = order.find((j) => !d[g][j]);
        if (i === undefined) { res.warnings.push(`${fmtD(fromKey(k))}: no hay casilla libre para ${c}`); continue; }
        d[g][i] = c; cells.add(`${k}|${g}|${i}`);
      }
    };
    for (const [k, a] of Object.entries(res.add)) { put(k, 'm', a.m); put(k, 't', a.t); put(k, 'n', a.n); }
    S.gen = { snapshot, opts, res, cells };
    S.cursor = new Date(opts.from.getFullYear(), opts.from.getMonth(), 1);
    S.view = 'sheet';
    render(); scrollTo(0, 0);
    toast(res.count ? `Listo: ${res.count} turnos propuestos. Revisalos y tocá Aplicar.` : 'No había nada para completar en esas fechas.');
  }, 40);
}

function genBanner() {
  if (!S.gen) return '';
  const { res, opts } = S.gen;
  const stats = res.stats.map((x) => `<span class="gst">${chip(x.code)} ${x.dias} días${x.noches ? ` · ${x.noches} noches` : ''}</span>`).join('');
  const warn = res.warnings.length
    ? `<div class="gwarn"><b>⚠ Ojo con esto (${res.warnings.length}):</b><ul>${res.warnings.slice(0, 12).map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>`
    : '<div class="gok">✔ Se cumplen todas las reglas.</div>';
  return `<div class="genbar">
    <div class="gtitle">⚡ Propuesta del ${fmtD(opts.from)} al ${fmtD(opts.to)} · ${res.count} turnos nuevos <small>(marcados con borde punteado)</small></div>
    ${warn}<div class="gstats">${stats}</div>
    <div class="gbtns"><button class="btn primary" data-gen="apply">Aplicar</button><button class="btn" data-gen="again">Otra opción</button><button class="btn" data-gen="discard">Descartar</button></div>
  </div>`;
}

$('main').addEventListener('click', (e) => {
  const b = e.target.closest('[data-gen]'); if (!b || !S.gen) return;
  const act = b.dataset.gen;
  if (act === 'apply') { S.gen = null; render(); toast('Aplicado. Tocá 💾 para guardarlo.'); }
  if (act === 'discard') { restoreGen(); render(); toast('Propuesta descartada'); }
  if (act === 'again') { const o = S.gen.opts; restoreGen(); runGen(o); }
});

// ---------- Personal ----------
$('btnPeople').onclick = () => {
  $('peopleList').innerHTML = '';
  const inferred = TurnosGen.inferGroups(S.data.people, S.data.days);
  S.data.people.forEach((p, i) => addPersonRow({ ...p, grupo: p.grupo || inferred[i].grupo }));
  $('peopleDlg').showModal();
};
function addPersonRow(p = { code: '', name: '' }) {
  const div = document.createElement('div'); div.className = 'pr';
  div.innerHTML = `<input class="code" maxlength="6" placeholder="Inic." value="${esc(p.code)}"><input class="name" maxlength="60" placeholder="Nombre (opcional)" value="${esc(p.name)}">` +
    `<select class="grupo"><option value="">—</option><option value="m"${p.grupo === 'm' ? ' selected' : ''}>Mañana</option><option value="t"${p.grupo === 't' ? ' selected' : ''}>Tarde</option></select>` +
    `<input type="checkbox" class="noches" title="Hace noches"${p.noches === false ? '' : ' checked'}><button type="button" title="Quitar" aria-label="Quitar">✕</button>`;
  div.querySelector('button').onclick = () => div.remove();
  $('peopleList').appendChild(div);
  return div;
}
$('pAdd').onclick = () => addPersonRow().querySelector('input').focus();
$('pCancel').onclick = () => $('peopleDlg').close();
$('peopleForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const seen = new Set();
  S.data.people = [...$('peopleList').querySelectorAll('.pr')].map((d) => ({
    code: d.querySelector('.code').value.toUpperCase().replace(/[^A-Z0-9ÑÁÉÍÓÚÜ]/g, '').slice(0, 6),
    name: d.querySelector('.name').value.trim().slice(0, 60),
    ...(d.querySelector('.grupo').value ? { grupo: d.querySelector('.grupo').value } : {}),
    ...(d.querySelector('.noches').checked ? {} : { noches: false }),
  })).filter((p) => p.code && !seen.has(p.code) && seen.add(p.code));
  $('peopleDlg').close(); render();
});

// ---------- Navegación ----------
function move(dir) {
  const c = S.cursor, n = new Date(c.getFullYear(), c.getMonth() + dir, 1);
  if (n < new Date(2026, 11, 1) || n > MAX) return;
  S.cursor = n; render();
}
$('btnPrev').onclick = () => move(-1);
$('btnNext').onclick = () => move(1);
$('btnToday').onclick = () => { S.cursor = clampDate(new Date()); if (S.view === 'stats') S.view = 'sheet'; render(); scrollToToday(); };
$('views').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  S.view = b.dataset.v; render();
});
$('mtabs').addEventListener('click', (e) => {
  const v = e.target.closest('[data-view]');
  if (v) { S.view = v.dataset.view; render(); scrollTo(0, 0); return; }
  const b = e.target.closest('[data-tab]'); if (!b) return;
  S.cursor = fromKey(b.dataset.tab); S.view = 'sheet'; render(); scrollTo(0, 0);
});
$('main').addEventListener('click', (e) => {
  const b = e.target.closest('[data-compact]'); if (!b) return;
  S.compactPref = b.dataset.compact; localStorage.setItem('turnos_compact', S.compactPref); renderMain();
});
narrowMQ.addEventListener('change', () => { if (!S.editing) renderMain(); });
function scrollToToday() {
  const tr = document.querySelector('.sheet tr.today');
  if (tr && narrowMQ.matches) tr.scrollIntoView({ block: 'center' });
}
$('people').addEventListener('click', (e) => {
  const p = e.target.closest('.person'); if (!p) return;
  S.hl = S.hl === p.dataset.code ? null : p.dataset.code;
  closeMenu(); applyHighlight();
});
$('btnAll').onclick = () => { S.hl = null; applyHighlight(); };
function closeMenu() { document.body.classList.remove('menu'); $('scrim').hidden = true; }
$('btnMenu').onclick = () => { const on = document.body.classList.toggle('menu'); $('scrim').hidden = !on; };
$('scrim').onclick = closeMenu;

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (S.editing) save(false); }
});
window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Util ----------
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(msg, bad) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 3000);
}

load().then(() => { render(); scrollToToday(); }).catch(() => { $('status').textContent = 'No se pudieron cargar los turnos. Revisá la conexión.'; render(); });
