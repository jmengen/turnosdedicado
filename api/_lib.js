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
// Acepta Upstash / Vercel KV por REST (KV_REST_API_URL + KV_REST_API_TOKEN)
// o cualquier Redis por conexión directa (REDIS_URL, p. ej. "Redis" del Marketplace de Vercel).
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TCP_URL = [process.env.REDIS_URL, process.env.KV_URL].find((u) => /^rediss?:\/\//.test(u || ''));
const LOCAL_FILE = process.env.LOCAL_STORE_FILE; // sólo para pruebas locales

const useRest = Boolean(REDIS_URL && REDIS_TOKEN);
const useRedis = useRest || Boolean(TCP_URL);
export const storeConfigured = () => useRedis || Boolean(LOCAL_FILE);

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
  if (!useRest) return (await tcp()).sendCommand(cmd.map(String));
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({ error: 'respuesta inválida de la base (' + r.status + ')' }));
  if (j.error) throw new Error(j.error);
  return j.result;
}

export async function loadData() {
  if (useRedis) {
    const raw = await redis('GET', DATA_KEY);
    return raw ? JSON.parse(raw) : structuredClone(seed);
  }
  if (LOCAL_FILE) {
    const fs = await import('node:fs/promises');
    try { return JSON.parse(await fs.readFile(LOCAL_FILE, 'utf8')); } catch { return structuredClone(seed); }
  }
  return structuredClone(seed);
}

export async function saveData(data) {
  const raw = JSON.stringify(data);
  if (useRedis) {
    await redis('SET', DATA_KEY, raw);
    // copia de respaldo por día (se conservan 60 días)
    const day = new Date().toISOString().slice(0, 10);
    await redis('SET', 'turnos:backup:' + day, raw, 'EX', 60 * 86400);
    return;
  }
  const fs = await import('node:fs/promises');
  await fs.writeFile(LOCAL_FILE, raw);
}

// Límite simple de intentos de login por IP
export async function tooManyAttempts(ip, failed) {
  if (!useRedis) return false;
  const key = 'turnos:login:' + ip;
  if (failed) {
    const n = await redis('INCR', key);
    if (n === 1) await redis('EXPIRE', key, 900);
    return n > 10;
  }
  const n = Number(await redis('GET', key)) || 0;
  return n >= 10;
}

// ---- Autenticación ----
function secret() {
  return process.env.SESSION_SECRET || REDIS_TOKEN || TCP_URL || (LOCAL_FILE ? 'local-dev-secret' : null);
}

export function checkCredentials(user, pass) {
  user = String(user || '').trim().toLowerCase();
  pass = String(pass || '');
  if (process.env.ADMIN_PASSWORD) {
    const u = (process.env.ADMIN_USER || DEFAULT_USER).toLowerCase();
    return user === u && safeEq(pass, process.env.ADMIN_PASSWORD);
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
