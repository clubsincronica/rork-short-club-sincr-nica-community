/**
 * Migración: deja la tabla `services` con todas las columnas que usa el código.
 *
 * Contexto: la tabla se creó en prod con un esquema viejo (sin `rating`,
 * `review_count`, `max_participants`, `available_spots`, `permissions`) y
 * `createService` inserta esas columnas -> 500 al crear un servicio
 * (`column "rating" of relation "services" does not exist`).
 *
 * Idempotente: se puede correr las veces que haga falta.
 *
 * Uso:
 *   cd backend
 *   npm run migrate:services
 *
 * Requiere `DATABASE_URL` (Postgres). Sin esa variable no hace nada.
 */
import { ensureServicesSchema, SERVICES_SCHEMA_COLUMNS } from '../db/schema-migrations';

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('[migrate:services] Falta DATABASE_URL. Abortando.');
    process.exit(1);
  }

  console.log('[migrate:services] Asegurando columnas de la tabla services...');
  const ensured = await ensureServicesSchema((message) => console.log(message));

  console.log(`[migrate:services] OK. Columnas garantizadas (${ensured.length}):`);
  for (const column of SERVICES_SCHEMA_COLUMNS) {
    console.log(`  - ${column.name}`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error('[migrate:services] Error:', error?.message || error);
  process.exit(1);
});
