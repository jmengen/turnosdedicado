import crypto from 'node:crypto';
import seed from './_seed.js';

// ---- Cuenta de edición ----
// La contraseña NO está en el repo: sólo su hash (scrypt). Se puede reemplazar
// definiendo ADMIN_USER y ADMIN_PASSWORD en las variables de entorno de Vercel.
const DEFAULT_USER = 'esa';
const DEFAULT_SALT = '66c0800f61391f4893afccdb598939eb';
const DEFAULT_HASH = '99f93c8d2896c256fcd40dc962a64ad6fbe4be060cf87ccb337d51f0c6ebbca4';

const DATA_KEY = 'turnos:data';

// ---- Almacenamiento ----
// Funciona con cualquiera de estas bases (la que esté conectada en Vercel):
//  · Postgres (Neon, Supabase, etc.): POSTGRES_URL o DATABASE_URL — la tabla se crea sola
//  · Upstash / Vercel KV por REST: KV_REST_API_URL + KV_REST_API_TOKEN
//  · Redis por conexión directa: REDIS_URL
const env = process.env;
const PG_URL = env.POSTGRES_URL || env.DATABASE_URL || env.POSTGRES_PRISMA_URL || env.SUPABASE_DB_URL || env.NEON_DATABASE_URL;
const REST_URL = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
const TCP_URL = [env.REDIS_URL, env.KV_URL].find((u) => /^rediss?:\/\//.test(u || ''));
const LOCAL_FILE = env.LOCAL_STORE_FILE; // sólo para pruebas locales

const backend = PG_URL ? 'pg' : REST_URL && REST_TOKEN ? 'rest' : TCP_URL ? 'redis' : LOCAL_FILE ? 'file' : null;
export const storeConfigured = () => Boolean(backend);

// --- Postgres ---
let pgSql, pgReady;
async function pg() {
  if (!pgSql) {
    const { default: postgres } = await import('postgres');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(PG_URL);
    pgSql = postgres(PG_URL, { prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10, ssl: local ? false : 'require', onnotice: () => {} });
  }
  if (!pgReady) {
    pgReady = pgSql`create table if not exists turnos_kv (k text primary key, v text not null, exp timestamptz)`
      .catch((e) => { pgReady = null; throw e; });
  }
  await pgReady;
  return pgSql;
}

// --- Redis ---
let tcpClient;
async function tcp() {
  if (tcpClient?.isOpen) return tcpClient;
  const { createClient } = await import('redis');
  tcpClient = createClient({ url: TCP_URL, socket: { connectTimeout: 8000 } });
  tcpClient.on('error', () => {});
  await tcpClient.connect();
  return tcpClient;
}
async function redis(...cmd) {
  if (backend === 'redis') return (await tcp()).sendCommand(cmd.map(String));
  const r = await fetch(REST_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REST_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({ error: 'respuesta inválida de la base (' + r.status + ')' }));
  if (j.error) throw new Error(j.error);
  return j.result;
}

// --- Operaciones genéricas: get / set (con vencimiento opcional) / incr ---
async function kvGet(k) {
  if (backend === 'pg') {
    const sql = await pg();
    const rows = await sql`select v from turnos_kv where k = ${k} and (exp is null or exp > now())`;
    return rows[0]?.v ?? null;
  }
  if (backend === 'file') {
    const fs = await import('node:fs/promises');
    try { return JSON.parse(await fs.readFile(LOCAL_FILE, 'utf8'))[k] ?? null; } catch { return null; }
  }
  return redis('GET', k);
}
async function kvSet(k, v, ttlSec) {
  if (backend === 'pg') {
    const sql = await pg();
    const exp = ttlSec ? new Date(Date.now() + ttlSec * 1000) : null;
    await sql`insert into turnos_kv (k, v, exp) values (${k}, ${v}, ${exp})
              on conflict (k) do update set v = excluded.v, exp = excluded.exp`;
    return;
  }
  if (backend === 'file') {
    const fs = await import('node:fs/promises');
    let all = {}; try { all = JSON.parse(await fs.readFile(LOCAL_FILE, 'utf8')); } catch {}
    all[k] = v; await fs.writeFile(LOCAL_FILE, JSON.stringify(all));
    return;
  }
  if (ttlSec) await redis('SET', k, v, 'EX', ttlSec); else await redis('SET', k, v);
}
async function kvIncr(k, ttlSec) {
  if (backend === 'pg') {
    const sql = await pg();
    const exp = new Date(Date.now() + ttlSec * 1000);
    const rows = await sql`insert into turnos_kv (k, v, exp) values (${k}, '1', ${exp})
      on conflict (k) do update set
        v = case when turnos_kv.exp < now() then '1' else ((turnos_kv.v)::int + 1)::text end,
        exp = case when turnos_kv.exp < now() then excluded.exp else turnos_kv.exp end
      returning v`;
    return Number(rows[0].v);
  }
  if (backend === 'file') return 0;
  const n = await redis('INCR', k);
  if (Number(n) === 1) await redis('EXPIRE', k, ttlSec);
  return Number(n);
}

export async function loadData() {
  if (!backend) return structuredClone(seed);
  const raw = await kvGet(DATA_KEY);
  return raw ? JSON.parse(raw) : structuredClone(seed);
}

export async function saveData(data) {
  const raw = JSON.stringify(data);
  await kvSet(DATA_KEY, raw);
  // copia de respaldo por día (se conserva 60 días)
  const day = new Date().toISOString().slice(0, 10);
  await kvSet('turnos:backup:' + day, raw, 60 * 86400);
  if (backend === 'pg') { const sql = await pg(); await sql`delete from turnos_kv where exp < now()`; }
}

// Límite simple de intentos de login por IP (10 fallos cada 15 minutos)
export async function tooManyAttempts(ip, failed) {
  if (!backend || backend === 'file') return false;
  const key = 'turnos:login:' + ip;
  if (failed) return (await kvIncr(key, 900)) > 10;
  return (Number(await kvGet(key)) || 0) >= 10;
}

// ---- Autenticación ----
function secret() {
  return env.SESSION_SECRET || PG_URL || REST_TOKEN || TCP_URL || (LOCAL_FILE ? 'local-dev-secret' : null);
}

export function checkCredentials(user, pass) {
  user = String(user || '').trim().toLowerCase();
  pass = String(pass || '');
  if (env.ADMIN_PASSWORD) {
    const u = (env.ADMIN_USER || DEFAULT_USER).toLowerCase();
    return user === u && safeEq(pass, env.ADMIN_PASSWORD);
  }
  if (user !== DEFAULT_USER) return false;
  const h = crypto.scryptSync(pass, DEFAULT_SALT, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return safeEq(h, DEFAULT_HASH);
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (s) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

export function makeToken(user) {
  const payload = b64(JSON.stringify({ u: user, exp: Date.now() + 30 * 86400 * 1000 }));
  return payload + '.' + sign(payload);
}

export function verifyToken(req) {
  if (!secret()) return null;
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [payload, sig] = tok.split('.');
  if (!payload || !sig || !safeEq(sign(payload), sig)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

export const canSign = () => Boolean(secret());

// ---- Validación de datos ----
const cell = (x) => String(x ?? '').toUpperCase().replace(/[^A-Z0-9ÑÁÉÍÓÚÜ .\/+-]/g, '').trim().slice(0, 12);
const arr = (a, n) => Array.from({ length: n }, (_, i) => cell(Array.isArray(a) ? a[i] : ''));

export function cleanData(body) {
  const people = (Array.isArray(body.people) ? body.people : []).slice(0, 60).map((p) => ({
    code: cell(p.code).slice(0, 6),
    name: String(p.name ?? '').slice(0, 60),
    ...(p.grupo === 'm' || p.grupo === 't' ? { grupo: p.grupo } : {}),
    ...(p.noches === false ? { noches: false } : {}),
  })).filter((p) => p.code);
  const days = {};
  const src = body.days && typeof body.days === 'object' ? body.days : {};
  for (const [k, d] of Object.entries(src)) {
    if (!/^20\d\d-\d\d-\d\d$/.test(k) || !d || typeof d !== 'object') continue;
    const rec = { m: arr(d.m, 4), i: arr(d.i, 2), t: arr(d.t, 4), n: arr(d.n, 3), gc: cell(d.gc), lic: arr(d.lic, 7) };
    if (d.fer) rec.fer = true;
    const nota = String(d.nota ?? '').slice(0, 200).trim();
    if (nota) rec.nota = nota;
    const empty = ![...rec.m, ...rec.i, ...rec.t, ...rec.n, ...rec.lic, rec.gc].some(Boolean);
    if (empty && !rec.fer && !rec.nota) continue;
    days[k] = rec;
  }
  if (Object.keys(days).length > 1000) throw new Error('demasiados días');
  return { people, days };
}

export function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const ch of req) { raw += ch; if (raw.length > 2e6) throw new Error('muy grande'); }
  return raw ? JSON.parse(raw) : {};
}
