'use strict';
/* =========================================================
   Generador automático de turnos
   Reglas:
   - Fines de semana: exactamente 1 persona en Mañana, 1 en Tarde, 1 en Noche.
   - Entre semana: 1 o 2 en Mañana y en Tarde, 1 en Noche.
   - Cada persona hace el turno de su grupo (Mañana o Tarde); las noches rotan entre todos.
   - Noches en bloques de N seguidas (5 o 6) por persona, con 2 días libres antes y 2 después.
   - Máximo 5 días de trabajo seguidos (un bloque sólo de noches puede ser de 6).
   - Descansos de 2 a 5 días seguidos.
   - Respeta todo lo que ya está cargado (licencias, turnos a mano, intermedio, GC).
   ========================================================= */
(function (root) {
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fmt = (d) => `${d.getDate()} ${MESES[d.getMonth()]}`;

  // Pequeño generador aleatorio con semilla (para poder "volver a generar" con otro resultado)
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }

  // Grupo de cada persona: el que tiene configurado, o el que más hizo en lo cargado
  function inferGroups(people, days) {
    const cnt = {};
    for (const d of Object.values(days)) {
      for (const g of ['m', 't']) for (const c of (d[g] || [])) if (c) { (cnt[c] ||= { m: 0, t: 0 })[g]++; }
    }
    return people.map((p) => {
      let grupo = p.grupo;
      if (grupo !== 'm' && grupo !== 't') {
        const c = cnt[p.code];
        grupo = c && (c.m || c.t) ? (c.m >= c.t ? 'm' : 't') : '';
      }
      return { code: p.code, name: p.name, grupo, noches: p.noches !== false };
    });
  }

  function generate(opts) {
    const { days, from, to } = opts;
    const nightLen = opts.nightLen === 6 ? 6 : 5;
    const extra = Math.max(0, Math.min(5, Number(opts.extra ?? 1) || 0)); // días extra por persona (pueden quedar de a 2)
    const MAXW = 5, MINR = 2, MAXR = 5, NREST = 2;
    const random = rng(opts.seed || Date.now());
    const people = inferGroups(opts.people || [], days).filter((p) => p.grupo);
    const warnings = [];
    if (!people.length) return { error: 'No hay personal con grupo (Mañana o Tarde) asignado.' };

    // ----- línea de tiempo: 14 días antes del rango y 7 después (como contexto) -----
    const PRE = 14, POST = 7;
    const start = addDays(from, -PRE);
    const T = Math.round((addDays(to, POST) - start) / 864e5) + 1;
    const dates = Array.from({ length: T }, (_, i) => addDays(start, i));
    const keys = dates.map(keyOf);
    const inRange = dates.map((d) => d >= from && d <= to);
    const r0 = PRE, r1 = PRE + Math.round((to - from) / 864e5); // índices del rango
    // fines de semana y feriados: 1 sola persona por turno
    const oneOnly = dates.map((d, i) => isWeekend(d) || !!(days[keys[i]] && days[keys[i]].fer));

    const P = people.length;
    const idx = Object.fromEntries(people.map((p, i) => [p.code, i]));
    // estado fijo por persona/día: 'W' trabajo, 'N' noche, 'L' licencia, 'O' libre, null = a decidir
    const st = people.map(() => Array(T).fill('O'));
    const fixed = people.map(() => Array(T).fill(true));
    // cobertura ya cargada por día y turno (m/t), incluye gente sin grupo
    const baseCov = { m: Array(T).fill(0), t: Array(T).fill(0) };
    const nightOwner = Array(T).fill(null); // índice de persona o -1 (otra persona)

    const wipe = (g) => opts.replace && ['m', 't', 'n'].includes(g);
    for (let d = 0; d < T; d++) {
      const day = days[keys[d]];
      if (!day) continue;
      const we = isWeekend(dates[d]);
      for (const g of ['m', 'i', 't', 'n', 'gc', 'lic']) {
        if (inRange[d] && wipe(g)) continue;
        let vals = g === 'gc' ? [day.gc] : (day[g] || []);
        if (we && ['m', 'i', 't'].includes(g)) vals = vals.slice(0, 1);
        for (const c of vals) {
          if (!c) continue;
          if (g === 'm' || g === 't') baseCov[g][d]++;
          if (g === 'n') nightOwner[d] = c in idx ? idx[c] : -1;
          if (!(c in idx)) continue;
          const pi = idx[c];
          st[pi][d] = g === 'lic' ? 'L' : g === 'n' ? 'N' : 'W';
        }
      }
    }

    // ----- 1) Noches: bloques rotativos -----
    const nightPeople = people.map((p, i) => i).filter((i) => people[i].noches);
    // orden alternando un grupo y otro: M1, T1, M2, T2...
    const gm = nightPeople.filter((i) => people[i].grupo === 'm');
    const gt = nightPeople.filter((i) => people[i].grupo === 't');
    const order = [];
    for (let i = 0; i < Math.max(gm.length, gt.length); i++) { if (gm[i] !== undefined) order.push(gm[i]); if (gt[i] !== undefined) order.push(gt[i]); }
    const baseSt = st.map((r) => r.slice());
    const baseNight = nightOwner.slice();
    // quién viene haciendo noches justo antes del rango
    let prevOwner = null, prevRun = 0;
    for (let d = r0 - 1; d >= 0; d--) {
      const o = nightOwner[d];
      if (o === null) break;
      if (prevOwner === null) prevOwner = o;
      if (o !== prevOwner) break;
      prevRun++;
    }
    const nightPlanned = Array(T).fill(false);
    // arma los bloques de noche; "first" = quién entra en el primer cambio de bloque
    function planNights(first) {
      for (let pi = 0; pi < P; pi++) st[pi] = baseSt[pi].slice();
      for (let d = 0; d < T; d++) { nightOwner[d] = baseNight[d]; nightPlanned[d] = false; }
      let owner = prevOwner, run = prevRun, firstUsed = false;
      for (let d = r0; d <= r1; d++) {
        if (nightOwner[d] !== null) { // ya cargada a mano
          if (nightOwner[d] === owner) run++; else { owner = nightOwner[d]; run = 1; }
          continue;
        }
        if (!order.length) { warnings.push(`${fmt(dates[d])}: no hay nadie para la noche`); continue; }
        if (owner === null || owner < 0 || run >= nightLen || st[owner][d] === 'L') {
          let next = !firstUsed ? first : order[(order.indexOf(owner) + 1) % order.length];
          firstUsed = true;
          for (let k = 0; k < order.length && st[next][d] === 'L'; k++) next = order[(order.indexOf(next) + 1) % order.length];
          owner = next; run = 0;
        }
        nightOwner[d] = owner; nightPlanned[d] = true; run++;
        st[owner][d] = 'N';
      }
    }

    // ----- 2) Turnos de día: búsqueda por "recocido simulado" -----
    // variables: persona de su grupo, día del rango, sin nada fijo ese día
    let cells = [];
    function buildCells() {
      cells = [];
      for (let pi = 0; pi < P; pi++) for (let d = 0; d < T; d++) {
        fixed[pi][d] = true;
        if (d >= r0 && d <= r1 && st[pi][d] === 'O') { fixed[pi][d] = false; cells.push([pi, d]); }
      }
    }
    const grp = people.map((p) => p.grupo);
    const x = people.map(() => Array(T).fill(0)); // 1 = trabaja su turno de día (variable)

    function seq(pi) { // secuencia final de la persona: W/N/L/O
      const s = st[pi].slice();
      for (let d = r0; d <= r1; d++) if (!fixed[pi][d] && x[pi][d]) s[d] = 'W';
      return s;
    }
    const isWork = (c) => c === 'W' || c === 'N';

    function personCost(pi, collect) {
      const s = seq(pi);
      let cost = 0;
      const gen = (a, b) => { for (let i = Math.max(a, r0); i <= Math.min(b, r1); i++) if (!fixed[pi][i] || nightPlanned[i] && s[i] === 'N') return true; return false; };
      // corridas
      let d = 0;
      while (d < T) {
        const work = isWork(s[d]);
        let e = d;
        while (e + 1 < T && isWork(s[e + 1]) === work) e++;
        const len = e - d + 1;
        const touches = e >= r0 && d <= r1; // toca el rango
        if (touches) {
          if (work) {
            const onlyN = s.slice(d, e + 1).every((c) => c === 'N');
            const max = onlyN ? Math.max(MAXW, nightLen) : MAXW;
            if (len > max && d > 0 && e < T - 1) {
              cost += 400 * (len - max);
              if (collect && gen(d, e)) collect.push(`${people[pi].code} trabaja ${len} días seguidos (${fmt(dates[d])} – ${fmt(dates[e])})`);
            }
          } else {
            const hasL = s.slice(d, e + 1).includes('L');
            if (d > 0 && e < T - 1 && len < MINR) {
              cost += 400 * (MINR - len);
              if (collect && gen(d, e)) collect.push(`${people[pi].code} descansa sólo ${len} día (${fmt(dates[d])})`);
            }
            if (!hasL && len > MAXR && d > 0) {
              const extra = len - MAXR;
              cost += 60 * extra;
              if (collect && e < T - 1 && gen(d, e)) collect.push(`${people[pi].code} descansa ${len} días seguidos (${fmt(dates[d])} – ${fmt(dates[e])})`);
            }
          }
        }
        d = e + 1;
      }
      // descanso alrededor de las noches
      for (let i = 0; i < T; i++) {
        if (s[i] !== 'N') continue;
        const startBlock = i === 0 || s[i - 1] !== 'N';
        const endBlock = i === T - 1 || s[i + 1] !== 'N';
        if (startBlock) for (let k = 1; k <= NREST; k++) {
          const j = i - k; if (j < 0) break;
          if (s[j] === 'W' && j >= r0 && j <= r1) { cost += 250; if (collect) collect.push(`${people[pi].code} trabaja el ${fmt(dates[j])}, poco antes de empezar las noches`); }
        }
        if (endBlock) for (let k = 1; k <= NREST; k++) {
          const j = i + k; if (j >= T) break;
          if (s[j] === 'W' && j >= r0 && j <= r1) { cost += 250; if (collect) collect.push(`${people[pi].code} trabaja el ${fmt(dates[j])}, poco después de terminar las noches`); }
        }
      }
      return cost;
    }

    function coverageCost(collect) {
      let cost = 0;
      for (let d = r0; d <= r1; d++) {
        const we = oneOnly[d];
        for (const g of ['m', 't']) {
          let c = baseCov[g][d];
          for (let pi = 0; pi < P; pi++) if (grp[pi] === g && !fixed[pi][d] && x[pi][d]) c++;
          const name = g === 'm' ? 'Mañana' : 'Tarde';
          if (c === 0) { cost += 1000; if (collect) collect.push(`${fmt(dates[d])}: ${name} sin nadie`); }
          else if (we && c > 1) { cost += 1500 * (c - 1); if (collect) collect.push(`${fmt(dates[d])}: ${c} personas en ${name} (${isWeekend(dates[d]) ? 'fin de semana' : 'feriado'})`); }
          else if (!we && c > 2) { cost += 1500 * (c - 2); if (collect) collect.push(`${fmt(dates[d])}: ${c} personas en ${name}`); }
          else if (c === 2 && !targets) cost += 6;
        }
      }
      return cost;
    }

    let targets = null; // días objetivo por persona (mínimo + extra)
    function workDays(pi) { let n = 0; const s = seq(pi); for (let d = r0; d <= r1; d++) if (isWork(s[d])) n++; return n; }
    function fairCost() {
      let cost = 0;
      if (targets) for (let pi = 0; pi < P; pi++) cost += 40 * Math.abs(workDays(pi) - targets[pi]);
      for (const g of ['m', 't']) {
        const members = people.map((p, i) => i).filter((i) => grp[i] === g);
        if (members.length < 2) continue;
        const tot = members.map((pi) => { let n = 0; const s = seq(pi); for (let d = r0; d <= r1; d++) if (isWork(s[d])) n++; return n; });
        const mean = tot.reduce((a, b) => a + b, 0) / tot.length;
        for (const t of tot) cost += 12 * Math.abs(t - mean);
      }
      return cost;
    }

    const pc = Array(P).fill(0);
    function totalCost() {
      let c = coverageCost() + fairCost();
      for (let pi = 0; pi < P; pi++) { pc[pi] = personCost(pi); c += pc[pi]; }
      return c;
    }

    function anneal(restarts, iters) {
      let best = null, bestCost = Infinity;
      for (let rs = 0; rs < restarts; rs++) {
        // inicio: patrón 5 trabajo / 2 libres desfasado por persona
        let off = Math.floor(random() * 7);
        for (let pi = 0; pi < P; pi++) {
          off += 3;
          for (let d = r0; d <= r1; d++) x[pi][d] = !fixed[pi][d] && ((d + off) % 7) < 5 ? 1 : 0;
        }
        let cur = totalCost();
        let temp = 400;
        const cool = Math.pow(0.3 / temp, 1 / iters);
        for (let it = 0; it < iters && cells.length && cur > 0; it++) {
          const [pi, d] = cells[Math.floor(random() * cells.length)];
          let pj = -1;
          // movimiento: cambiar un día, o intercambiar el día entre dos del mismo grupo
          if (random() < 0.4) {
            const mates = [];
            for (let qi = 0; qi < P; qi++) if (qi !== pi && grp[qi] === grp[pi] && !fixed[qi][d] && x[qi][d] !== x[pi][d]) mates.push(qi);
            if (mates.length) pj = mates[Math.floor(random() * mates.length)];
          }
          x[pi][d] ^= 1; if (pj >= 0) x[pj][d] ^= 1;
          const next = totalCost();
          const delta = next - cur;
          if (delta <= 0 || random() < Math.exp(-delta / temp)) cur = next;
          else { x[pi][d] ^= 1; if (pj >= 0) x[pj][d] ^= 1; }
          temp *= cool;
        }
        if (cur < bestCost) { bestCost = cur; best = x.map((r) => r.slice()); }
      }
      for (let pi = 0; pi < P; pi++) x[pi] = best[pi];
      return bestCost;
    }

    // ¿quién conviene que entre primero a la noche? se prueban todos y se elige el mejor
    const startIdx = prevOwner !== null && prevOwner >= 0 && order.includes(prevOwner) ? order.indexOf(prevOwner) + 1 : 0;
    const candidates = order.length ? order.map((_, i) => order[(startIdx + i) % order.length]) : [null];
    let bestFirst = candidates[0], bestTry = Infinity;
    if (candidates.length > 1) {
      for (const c of candidates) {
        planNights(c); buildCells();
        // pequeño desempate a favor del orden normal de rotación
        const cost = anneal(1, opts.quickIters || 12000) + candidates.indexOf(c) * 150;
        if (cost < bestTry) { bestTry = cost; bestFirst = c; }
      }
    }
    planNights(bestFirst); buildCells();
    let bestCost = anneal(opts.restarts || 3, opts.iters || 30000);
    if (extra > 0) {
      // con el mínimo ya resuelto, a cada persona se le suma "extra" días
      const minimo = people.map((_, pi) => workDays(pi));
      targets = minimo.map((n) => n + extra);
      bestCost = anneal(opts.restarts || 3, opts.iters || 30000);
      for (let pi = 0; pi < P; pi++) {
        const got = workDays(pi) - minimo[pi];
        if (got < extra) warnings.push(`${people[pi].code}: sólo se le pudo sumar ${got} día${got === 1 ? '' : 's'} extra sin romper los descansos`);
      }
    }

    // ----- repaso final: nunca más de 1 por turno el fin de semana ni más de 2 entre semana -----
    for (let d = r0; d <= r1; d++) {
      const lim = oneOnly[d] ? 1 : 2;
      for (const g of ['m', 't']) {
        for (;;) {
          const on = []; for (let pi = 0; pi < P; pi++) if (grp[pi] === g && !fixed[pi][d] && x[pi][d]) on.push(pi);
          if (!on.length || baseCov[g][d] + on.length <= lim) break;
          let bestPi = on[0], bestC = Infinity;
          for (const pi of on) { x[pi][d] = 0; const c = totalCost(); if (c < bestC) { bestC = c; bestPi = pi; } x[pi][d] = 1; }
          x[bestPi][d] = 0;
        }
      }
    }

    // ----- avisos de lo que no se pudo cumplir -----
    const issues = [];
    coverageCost(issues);
    for (let pi = 0; pi < P; pi++) personCost(pi, issues);

    // ----- resultado: qué agregar en cada día -----
    const add = {};
    let count = 0;
    for (let d = r0; d <= r1; d++) {
      const k = keys[d];
      const a = { m: [], t: [], n: [] };
      for (let pi = 0; pi < P; pi++) if (!fixed[pi][d] && x[pi][d]) a[grp[pi]].push(people[pi].code);
      if (nightPlanned[d]) a.n.push(people[nightOwner[d]].code);
      if (a.m.length || a.t.length || a.n.length) { add[k] = a; count += a.m.length + a.t.length + a.n.length; }
    }
    // resumen por persona
    const stats = people.map((p, pi) => {
      const s = seq(pi); let dias = 0, noches = 0;
      for (let d = r0; d <= r1; d++) { if (isWork(s[d])) dias++; if (s[d] === 'N') noches++; }
      return { code: p.code, grupo: p.grupo, dias, noches };
    });
    return { add, count, warnings: warnings.concat([...new Set(issues)]), stats, cost: bestCost };
  }

  root.TurnosGen = { generate, inferGroups };
})(typeof window !== 'undefined' ? window : globalThis);
