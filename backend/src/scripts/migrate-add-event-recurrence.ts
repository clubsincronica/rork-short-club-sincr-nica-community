/**
 * Migración: agrega a la tabla `events` las columnas de RECURRENCIA.
 *
 * Contexto: `create-action` ofrece "evento recurrente" (fecha de inicio, fecha
 * de fin y días de la semana) y el front manda esos campos, pero la tabla
 * `events` de prod no los tenía ⇒ se perdían en silencio y los recurrentes no
 * funcionaban (2026-12-04, pedido de Mati).
 *
 * Idempotente: se puede correr las veces que haga falta. La misma migración
 * se aplica al arrancar el backend (`initializeDatabase`).
 *
 * Uso:
 *   cd backend
 *   npm run migrate:events
 *
 * Requiere `DATABASE_URL` (Postgres). Sin esa variable no hace nada.
 */
import { ensureEventsSchema, EVENTS_SCHEMA_COLUMNS } from '../db/schema-migrations';

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('[migrate:events] Falta DATABASE_URL. Abortando.');
    process.exit(1);
  }

  console.log('[migrate:events] Asegurando columnas de recurrencia en events...');
  const ensured = await ensureEventsSchema((message) => console.log(message));

  console.log(`[migrate:events] OK. Columnas garantizadas (${ensured.length}):`);
  for (const column of EVENTS_SCHEMA_COLUMNS) {
    console.log(`  - ${column.name}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error('[migrate:events] Error:', error?.message || error);
  process.exit(1);
});
