# Turnos ESA 2027

Calendario de turnos estilo Google Calendar.

- **Ver** (sin cuenta): vistas Mes, Semana, Agenda y Resumen. Filtro por persona en el panel izquierdo
  (clic para mostrar/ocultar, doble clic para ver sólo a esa persona).
- **Editar** (con usuario y clave): abre la planilla tipo Excel con los mismos bloques del archivo
  original (Mañana / Intermedio / Tarde / Noche / GC / Licencias / Obs.). Los fines de semana tienen
  las celdas combinadas igual que en el Excel. Se guarda con el botón 💾 o `Ctrl+S`, y quienes estén mirando
  ven el cambio solos (se refresca cada minuto).
- **Resumen**: cuenta los días trabajados por cada persona (por mes y total del año) y el desglose por turno,
  fines de semana, feriados y licencias.

Incluye diciembre 2026 y del 1 al 3 de enero 2027 tal como estaban en `Turnos_ESA_2026_V2.xlsx`.

## Publicar en Vercel

1. En Vercel: **Add New → Project** e importar este repositorio (`turnosdedicado`). Framework: *Other*. Deploy.
2. En el proyecto: **Storage → Create Database** y elegir una base gratis, conectándola al proyecto.
   Sirve cualquiera de estas, la app detecta sola cuál hay:
   - **Neon** o **Supabase** (Postgres) → usa `POSTGRES_URL` o `DATABASE_URL`. La tabla `turnos_kv` se crea sola.
   - **Upstash** o **Redis** → usa `KV_REST_API_URL` + `KV_REST_API_TOKEN`, o `REDIS_URL`.
3. **Deployments → Redeploy** para que tome las variables.

Sin la base conectada la página se ve, pero no se puede guardar (avisa en el panel izquierdo).

### Variables opcionales
- `ADMIN_USER` / `ADMIN_PASSWORD`: para cambiar el usuario y la clave de edición sin tocar el código.
- `SESSION_SECRET`: secreto para firmar las sesiones (si no está, usa el token de la base).

La clave no está guardada en el repo, sólo su hash. Cada vez que se guarda queda una copia de respaldo del día
en la base (se conserva 60 días, clave `turnos:backup:AAAA-MM-DD`).
Con `npm run dev` se guarda en `.local-data.json`; para probar con una base, definí `POSTGRES_URL` o `REDIS_URL`.

## Probar en tu compu

```bash
npm run dev   # http://localhost:3000 (guarda en .local-data.json)
```
