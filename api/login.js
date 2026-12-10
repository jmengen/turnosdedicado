import { checkCredentials, makeToken, canSign, tooManyAttempts, ipOf, readJson } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const ip = ipOf(req);
  try {
    if (await tooManyAttempts(ip, false)) {
      return res.status(429).json({ error: 'Demasiados intentos. Probá de nuevo en 15 minutos.' });
    }
    const { user, password } = await readJson(req);
    if (!checkCredentials(user, password)) {
      await tooManyAttempts(ip, true);
      await new Promise((r) => setTimeout(r, 700));
      return res.status(401).json({ error: 'Usuario o clave incorrectos' });
    }
    if (!canSign()) {
      return res.status(503).json({ error: 'Falta conectar la base de datos (Upstash Redis) en Vercel.' });
    }
    return res.status(200).json({ token: makeToken(String(user).trim().toLowerCase()) });
  } catch (e) {
    return res.status(500).json({ error: 'Error: ' + e.message });
  }
}
