import { loadData, saveData, verifyToken, cleanData, storeConfigured, readJson } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const data = await loadData();
      return res.status(200).json({ ...data, storeConfigured: storeConfigured() });
    }
    if (req.method === 'PUT') {
      const who = verifyToken(req);
      if (!who) return res.status(401).json({ error: 'Sesión vencida. Iniciá sesión de nuevo.' });
      if (!storeConfigured()) {
        return res.status(503).json({ error: 'Falta conectar la base de datos (Upstash Redis) en Vercel.' });
      }
      const body = await readJson(req);
      const current = await loadData();
      if (!body.force && Number(body.baseVersion) !== Number(current.version || 0)) {
        return res.status(409).json({ error: 'conflict', version: current.version, updatedAt: current.updatedAt });
      }
      const clean = cleanData(body);
      const next = { ...clean, version: (current.version || 0) + 1, updatedAt: new Date().toISOString(), updatedBy: who.u };
      await saveData(next);
      return res.status(200).json({ ok: true, version: next.version, updatedAt: next.updatedAt });
    }
    return res.status(405).json({ error: 'Método no permitido' });
  } catch (e) {
    return res.status(500).json({ error: 'Error: ' + e.message });
  }
}
