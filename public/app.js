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
  view: localStorage.getItem('turnos_view') || (innerWidth < 720 ? 'agenda' : 'month'),
  cursor: clampDate(new Date()),
  hidden: new Set(JSON.parse(localStorage.getItem('turnos_hidden') || '[]')),
};
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => keyOf(a) === keyOf(b);
const inRange = (d) => d >= MIN && d <= MAX;
const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const daysIn = (y, m0) => new Date(y, m0 + 1, 0).getDate();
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
const visible = (code) => !S.hidden.has(code);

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
  $('btnSave').hidden = $('btnDone').hidden = $('btnPeople').hidden = !S.editing;
  $('views').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.view));
  $('codes').innerHTML = S.data.people.map((p) => `<option value="${esc(p.code)}">${esc(p.name)}</option>`).join('');
  $('label').textContent = labelText();
  renderSide();
  renderMain();
  updateDirty();
}
function renderMain() {
  const main = $('main');
  if (S.editing) renderSheet(main);
  else ({ month: renderMonth, week: renderWeek, agenda: renderAgenda, stats: renderStats }[S.view] || renderMonth)(main);
}
function syncPeopleFilter() {
  localStorage.setItem('turnos_hidden', JSON.stringify([...S.hidden]));
  $('people').querySelectorAll('.person').forEach((el) => el.classList.toggle('on', visible(el.dataset.code)));
  $('btnAll').hidden = S.hidden.size === 0;
  renderMain();
}

function labelText() {
  const c = S.cursor;
  if (!S.editing && S.view === 'week') {
    const a = mondayOf(c), b = addDays(a, 6);
    if (a.getMonth() === b.getMonth()) return `${a.getDate()} – ${b.getDate()} ${SHORT_M[a.getMonth()].toLowerCase()} ${b.getFullYear()}`;
    return `${a.getDate()} ${SHORT_M[a.getMonth()].toLowerCase()} – ${b.getDate()} ${SHORT_M[b.getMonth()].toLowerCase()} ${b.getFullYear()}`;
  }
  if (!S.editing && S.view === 'stats') return 'Resumen 2027';
  return `${MONTH_NAMES[c.getMonth()]} ${c.getFullYear()}`;
}

function updateDirty() {
  const d = isDirty();
  $('dirty').hidden = !d;
  $('btnSave').disabled = !d;
}

function renderSide() {
  // mini calendario
  const c = S.cursor, y = c.getFullYear(), m = c.getMonth();
  const first = mondayOf(new Date(y, m, 1)), today = new Date();
  let h = `<div class="mini-h"><span>${MONTH_NAMES[m]} ${y}</span><span style="display:flex">
    <button class="icon-btn" data-mini="-1" aria-label="Mes anterior"><svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg></button>
    <button class="icon-btn" data-mini="1" aria-label="Mes siguiente"><svg viewBox="0 0 24 24"><path d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z"/></svg></button></span></div><div class="mini-g">`;
  h += ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<div class="wd">${x}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = addDays(first, i);
    const cl = [d.getMonth() !== m ? 'out' : '', sameDay(d, today) ? 'today' : sameDay(d, c) ? 'sel' : ''].filter(Boolean).join(' ');
    h += `<button class="${cl}" data-go="${keyOf(d)}"${inRange(d) ? '' : ' disabled'}>${d.getDate()}</button>`;
  }
  $('mini').innerHTML = h + '</div>';

  // personal (filtro como "Mis calendarios")
  $('people').innerHTML = S.data.people.map((p) => `<div class="person${visible(p.code) ? ' on' : ''}" data-code="${esc(p.code)}" style="${pStyle(p.code)}">
    <span class="box"><svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></span>
    <span class="nm">${esc(p.code)}${p.name ? ` <small>· ${esc(p.name)}</small>` : ''}</span></div>`).join('');
  $('btnAll').hidden = S.hidden.size === 0;

  // días trabajados del mes
  const st = statsFor(new Date(y, m, 1), new Date(y, m, daysIn(y, m)));
  const codes = allCodes(st).filter((x) => st[x]);
  const max = Math.max(1, ...codes.map((x) => st[x].days));
  $('sideMonth').textContent = SHORT_M[m].toLowerCase();
  $('sideStats').innerHTML = codes.length ? codes.map((x) => `<div class="srow" style="${pStyle(x)}" title="${st[x].days} días trabajados${st[x].lic ? ` · ${st[x].lic} de licencia` : ''}">
      ${chip(x)}<span class="bar"><i style="width:${(st[x].days / max) * 100}%"></i></span><b>${st[x].days}</b></div>`).join('')
    : '<div class="muted">Sin turnos cargados</div>';

  $('shiftLegend').innerHTML = GROUPS.filter((g) => !g.text).map((g) => `<span><i class="sh sh-${g.key}">${g.letter}</i>${g.label}</span>`).join('');

  let s = S.meta?.updatedAt ? 'Actualizado ' + new Date(S.meta.updatedAt).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : 'Vista pública';
  if (S.editing) s = 'Modo edición · ' + s;
  if (!S.storeConfigured) s += ' · ⚠ base de datos sin conectar (no se puede guardar)';
  $('status').textContent = s;
  $('btnLogout').hidden = !tokenValid();
}

// ---------- Vista Mes ----------
function renderMonth(main) {
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth();
  const start = mondayOf(new Date(y, m, 1));
  const end = addDays(mondayOf(new Date(y, m, daysIn(y, m))), 6);
  const ndays = Math.round((end - start) / 864e5) + 1;
  const vis = S.data.people.filter((p) => visible(p.code));
  const only = vis.length === 1 && S.data.people.length > 1 ? vis[0].code : null;
  const today = new Date();
  let h = `<div class="month${only ? ' only' : ''}"><div class="mhead">${WD_HEAD.map((w) => `<div>${w}</div>`).join('')}</div><div class="mgrid" style="grid-template-rows:repeat(${ndays / 7},minmax(0,1fr))">`;
  for (let i = 0; i < ndays; i++) {
    const d = addDays(start, i), k = keyOf(d), day = S.data.days[k];
    const ok = inRange(d);
    const cl = ['mcell', d.getMonth() !== m ? 'out' : '', isWeekend(d) ? 'we' : '', day?.fer ? 'fer' : '', ok ? '' : 'dis', sameDay(d, today) ? 'today' : ''].filter(Boolean).join(' ');
    h += `<div class="${cl}"${ok ? ` data-day="${k}"` : ''}><div class="top-row"><span class="dn">${d.getDate() === 1 ? SHORT_M[d.getMonth()] + ' ' : ''}${d.getDate()}</span>${day?.fer ? '<span class="ferlbl">Feriado</span>' : ''}</div>`;
    if (ok) h += cellEvents(k, only);
    h += '</div>';
  }
  main.innerHTML = h + '</div></div>';
}

function cellEvents(k, only) {
  const es = entries(k).filter((e) => visible(e.code));
  let h = '';
  if (only) {
    for (const e of es) h += `<div class="ev full" style="${pStyle(e.code)}">${e.g.label}${e.slot ? ' · ' + e.slot : ''}</div>`;
  } else {
    for (const g of GROUPS) {
      if (g.text) continue;
      const codes = [...new Set(es.filter((e) => e.g === g).map((e) => e.code))];
      if (codes.length) h += `<div class="ev" title="${g.label}"><i class="sh sh-${g.key}">${g.letter}</i>${codes.map(chip).join('')}</div>`;
    }
  }
  const nota = S.data.days[k]?.nota;
  if (nota) h += `<div class="note" title="${esc(nota)}">${esc(nota)}</div>`;
  return h;
}

// ---------- Vista Semana ----------
function renderWeek(main) {
  const a = mondayOf(S.cursor), today = new Date();
  const days = Array.from({ length: 7 }, (_, i) => addDays(a, i));
  let h = '<div class="week"><div class="wtable"><div></div>';
  for (const d of days) {
    const day = S.data.days[keyOf(d)];
    h += `<div class="wh${day?.fer ? ' fer' : ''}"${inRange(d) ? ` data-day="${keyOf(d)}"` : ''}><div class="wd">${WD_HEAD[(d.getDay() + 6) % 7]}</div><span class="dn${sameDay(d, today) ? ' today' : ''}">${d.getDate()}</span>${day?.fer ? '<div class="ferlbl">Feriado</div>' : ''}</div>`;
  }
  for (const g of GROUPS) {
    h += `<div class="wl">${g.text ? '' : `<i class="sh sh-${g.key}">${g.letter}</i>`}${g.label}</div>`;
    for (const d of days) {
      const k = keyOf(d), ok = inRange(d);
      const cl = ['wc', isWeekend(d) ? 'we' : '', S.data.days[k]?.fer ? 'fer' : ''].filter(Boolean).join(' ');
      let inner = '';
      if (ok && g.text) { const n = S.data.days[k]?.nota; if (n) inner = `<div class="note">${esc(n)}</div>`; }
      else if (ok) inner = entries(k).filter((e) => e.g === g && visible(e.code))
        .map((e) => `<div class="blk" style="${pStyle(e.code)}">${esc(e.code)}${e.slot ? `<small>${e.slot}</small>` : ''}</div>`).join('');
      h += `<div class="${cl}"${ok ? ` data-day="${k}"` : ''}>${inner}</div>`;
    }
  }
  main.innerHTML = h + '</div></div>';
}

// ---------- Vista Agenda ----------
function renderAgenda(main) {
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth(), today = new Date();
  const filtering = S.hidden.size > 0;
  let h = `<div class="agenda"><div class="amonth">${MONTH_NAMES[m]} ${y}</div>`;
  let any = false;
  for (let i = 1; i <= daysIn(y, m); i++) {
    const d = new Date(y, m, i), k = keyOf(d), day = S.data.days[k];
    const es = entries(k).filter((e) => visible(e.code));
    if (filtering && !es.length) continue;
    any = true;
    let lines = '';
    for (const g of GROUPS) {
      if (g.text) continue;
      const list = es.filter((e) => e.g === g);
      if (list.length) lines += `<div class="aline"><i class="sh sh-${g.key}">${g.letter}</i><span class="lbl">${g.label}</span><span class="ps">${list.map((e) => chip(e.code)).join('')}</span></div>`;
    }
    if (day?.nota) lines += `<div class="aline"><i class="sh sh-nota">i</i><span>${esc(day.nota)}</span></div>`;
    if (!lines) lines = '<div class="aempty">Sin turnos cargados</div>';
    h += `<div class="aday${day?.fer ? ' fer' : ''}${sameDay(d, today) ? ' today' : ''}" data-day="${k}" id="ag-${k}">
      <div class="adate"><span class="dn">${i}</span><span class="wd">${WD_SHORT[d.getDay()]}${day?.fer ? '<br>feriado' : ''}</span></div><div class="alines">${lines}</div></div>`;
  }
  if (!any) h += '<div class="aempty">No hay turnos para las personas seleccionadas este mes.</div>';
  main.innerHTML = h + '</div>';
  const t = document.getElementById('ag-' + keyOf(S.cursor));
  if (t && S.cursor.getDate() > 1) { t.scrollIntoView({ block: 'start' }); scrollBy(0, -(document.querySelector('.top').offsetHeight + 8)); }
  else scrollTo(0, 0);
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

// ---------- Detalle del día ----------
function openDay(k) {
  const d = fromKey(k), day = S.data.days[k];
  const prev = addDays(d, -1), next = addDays(d, 1);
  let h = `<div class="dh"><button class="icon-btn" data-dnav="${keyOf(prev)}"${inRange(prev) ? '' : ' disabled'} aria-label="Día anterior"><svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg></button>
    <h2>${WD_LONG[d.getDay()]} ${d.getDate()} de ${MONTH_NAMES[d.getMonth()].toLowerCase()} ${d.getFullYear()}</h2>
    <button class="icon-btn" data-dnav="${keyOf(next)}"${inRange(next) ? '' : ' disabled'} aria-label="Día siguiente"><svg viewBox="0 0 24 24"><path d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z"/></svg></button></div>`;
  if (day?.fer) h += '<p><span class="ferbadge">Feriado</span></p>';
  const es = entries(k);
  for (const g of GROUPS) {
    if (g.text) continue;
    const list = es.filter((e) => e.g === g);
    if (!list.length) continue;
    h += `<div class="dline"><span class="lbl"><i class="sh sh-${g.key}">${g.letter}</i> ${g.label}</span><span class="ps">${list.map((e) => `<span class="slot">${chip(e.code)}${e.slot ? `<small>${e.slot}</small>` : ''}</span>`).join('')}</span></div>`;
  }
  if (day?.nota) h += `<div class="dline"><span class="lbl">Obs.</span><span>${esc(day.nota)}</span></div>`;
  if (!es.length && !day?.nota) h += '<p class="muted">No hay turnos cargados para este día.</p>';
  h += `<div class="row">${tokenValid() ? '<button class="btn" data-editday="' + k + '">Editar</button>' : ''}<button class="btn primary" data-close>Cerrar</button></div>`;
  const dlg = $('dayDlg'); dlg.innerHTML = h;
  if (!dlg.open) dlg.showModal();
}
$('dayDlg').addEventListener('click', (e) => {
  const dlg = $('dayDlg');
  if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
  const nav = e.target.closest('[data-dnav]'); if (nav && !nav.disabled) return openDay(nav.dataset.dnav);
  const ed = e.target.closest('[data-editday]');
  if (ed) { dlg.close(); S.cursor = fromKey(ed.dataset.editday); startEdit(ed.dataset.editday); }
});

// ---------- Planilla tipo Excel (modo edición) ----------
function renderSheet(main) {
  const y = S.cursor.getFullYear(), m = S.cursor.getMonth(), today = new Date();
  let h = `<div class="sheetwrap"><div class="help">Escribí las iniciales y movete con <b>Enter</b>, <b>Tab</b> o las <b>flechas</b>. Podés <b>pegar</b> un bloque copiado del Excel.
    Tocá el <b>día</b> para marcarlo feriado. Cambiá de mes con las flechas de arriba. Guardá con 💾 o <b>Ctrl+S</b>.</div>
    <h2 class="mtitle">${MONTH_NAMES[m].toUpperCase()} ${y}</h2><div class="scroll"><table class="sheet">`;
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
    h += `<tr data-k="${k}"${cl ? ` class="${cl}"` : ''}><td class="day" title="Tocá para marcar/desmarcar feriado"><small>${WD_SHORT[d.getDay()]}</small>${dn}</td>`;
    COLS.forEach((col, ci) => {
      const merged = we && col.g.mergeWeekend;
      if (merged && !col.first) return;
      const span = merged ? col.g.n : 1;
      const v = getVal(day, col);
      const tcl = ['c', col.first ? 'g' : '', col.g.text ? 'nota' : '', v && !col.g.text ? 'has' : ''].filter(Boolean).join(' ');
      h += `<td class="${tcl}"${span > 1 ? ` colspan="${span}"` : ''}${v && !col.g.text ? ` style="${pStyle(v)}"` : ''}>` +
        `<input data-r="${dn}" data-c="${ci}" data-span="${span}" value="${esc(v)}"${col.g.text ? ' maxlength="200"' : ' maxlength="12" list="codes"'} autocomplete="off" spellcheck="false" aria-label="${k} ${col.g.label}"></td>`;
    });
    h += '</tr>';
  }
  main.innerHTML = h + '</tbody></table></div></div>';
  wireSheet(main.querySelector('table.sheet'));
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
  if (!isText) {
    td.classList.toggle('has', !!v);
    if (v) td.setAttribute('style', pStyle(v)); else td.removeAttribute('style');
  }
  updateDirty(); debounceSide();
}
let sideT; function debounceSide() { clearTimeout(sideT); sideT = setTimeout(renderSide, 250); }

// ---------- Modo edición ----------
async function startEdit(focusKey) {
  if (!tokenValid()) { S.pendingEdit = focusKey || true; return openLogin(); }
  try { if (!isDirty()) await load(); } catch { /* sigue con lo que hay */ }
  S.editing = true; closeMenu(); render(); scrollTo(0, 0);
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

// ---------- Personal ----------
$('btnPeople').onclick = () => {
  $('peopleList').innerHTML = '';
  S.data.people.forEach((p) => addPersonRow(p));
  $('peopleDlg').showModal();
};
function addPersonRow(p = { code: '', name: '' }) {
  const div = document.createElement('div'); div.className = 'pr';
  div.innerHTML = `<input class="code" maxlength="6" placeholder="Inic." value="${esc(p.code)}"><input class="name" maxlength="60" placeholder="Nombre (opcional)" value="${esc(p.name)}"><button type="button" title="Quitar" aria-label="Quitar">✕</button>`;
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
  })).filter((p) => p.code && !seen.has(p.code) && seen.add(p.code));
  $('peopleDlg').close(); render();
});

// ---------- Navegación ----------
function move(dir) {
  const c = S.cursor;
  let n;
  if (!S.editing && S.view === 'week') n = addDays(c, 7 * dir);
  else { n = new Date(c.getFullYear(), c.getMonth() + dir, 1); }
  if (!S.editing && S.view === 'week') { if (addDays(mondayOf(n), 6) < MIN || mondayOf(n) > MAX) return; }
  S.cursor = clampDate(n); render();
}
$('btnPrev').onclick = () => move(-1);
$('btnNext').onclick = () => move(1);
$('btnToday').onclick = () => { S.cursor = clampDate(new Date()); render(); };
$('views').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  S.view = b.dataset.v; localStorage.setItem('turnos_view', S.view); render();
});
$('mini').addEventListener('click', (e) => {
  const mn = e.target.closest('[data-mini]');
  if (mn) { const c = S.cursor; S.cursor = clampDate(new Date(c.getFullYear(), c.getMonth() + +mn.dataset.mini, 1)); return render(); }
  const g = e.target.closest('[data-go]');
  if (g) { S.cursor = fromKey(g.dataset.go); closeMenu(); render(); }
});
$('people').addEventListener('click', (e) => {
  const p = e.target.closest('.person'); if (!p) return;
  const c = p.dataset.code;
  if (S.hidden.has(c)) S.hidden.delete(c); else S.hidden.add(c);
  syncPeopleFilter();
});
$('people').addEventListener('dblclick', (e) => { // doble clic: ver sólo esa persona
  const p = e.target.closest('.person'); if (!p) return;
  S.hidden = new Set(S.data.people.map((x) => x.code).filter((x) => x !== p.dataset.code));
  syncPeopleFilter();
});
$('btnAll').onclick = () => { S.hidden.clear(); syncPeopleFilter(); };
$('main').addEventListener('click', (e) => {
  if (S.editing) return;
  const c = e.target.closest('[data-day]'); if (c) openDay(c.dataset.day);
});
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

load().then(render).catch(() => { $('status').textContent = 'No se pudieron cargar los turnos. Revisá la conexión.'; render(); });
