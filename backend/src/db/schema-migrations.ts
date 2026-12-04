/**
 * Migraciones de schema idempotentes.
 *
 * Por qué existe:
 * `CREATE TABLE IF NOT EXISTS` NO agrega columnas a una tabla que ya existe.
 * La tabla `services` de Postgres (prod) se había creado con el esquema viejo
 * (sin `rating`, `review_count`, `max_participants`, `available_spots`,
 * `permissions`) y el `INSERT` de `serviceQueries.createService` sí las
 * nombraba -> 500:
 *   `column "rating" of relation "services" does not exist`
 *
 * Regla del repo: los cambios de schema van en un script de
 * `backend/src/scripts/`, nunca a mano en la DB. Acá vive la definición
 * (una sola fuente de verdad) y `scripts/migrate-services-schema.ts` la
 * ejecuta. `initializeDatabase()` también la aplica al arrancar, así que
 * cualquier deploy deja el schema sano (es idempotente).
 *
 * Todas las sentencias son `ADD COLUMN IF NOT EXISTS`: se pueden correr
 * cuántas veces se quiera y sobre cualquier variante del schema.
 */

/** Columnas que el código usa y que pueden faltar según cuándo se creó la tabla. */
export const SERVICES_SCHEMA_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'rating', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS rating DECIMAL(3,2) DEFAULT 0' },
  { name: 'review_count', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS review_count INTEGER DEFAULT 0' },
  { name: 'status', ddl: "ALTER TABLE services ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active'" },
  { name: 'is_active', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true' },
  { name: 'start_date', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS start_date TEXT' },
  { name: 'end_date', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS end_date TEXT' },
  { name: 'is_scheduled', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS is_scheduled BOOLEAN DEFAULT false' },
  { name: 'schedule', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS schedule TEXT' },
  { name: 'max_participants', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS max_participants INTEGER DEFAULT 10' },
  { name: 'available_spots', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS available_spots INTEGER DEFAULT 10' },
  { name: 'permissions', ddl: 'ALTER TABLE services ADD COLUMN IF NOT EXISTS permissions TEXT' },
];

/**
 * Columnas de `events` para la RECURRENCIA (2026-12-04).
 *
 * Antes, `create-action` ofrecía "evento recurrente" (fechas + días) y el
 * `addEvent` del front mandaba los campos... pero la tabla `events` no los
 * tenía ⇒ se perdían en silencio y los recurrentes NO funcionaban.
 *
 * `days_of_week` guarda JSON con 0-6 (0 = domingo, como
 * `services.schedule.dayOfWeek`). `parent_event_id` es NULL en la raíz de la
 * serie y apunta a la raíz en cada ocurrencia materializada.
 */
export const EVENTS_SCHEMA_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'is_recurring', ddl: 'ALTER TABLE events ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN DEFAULT false' },
  { name: 'recurring_start_date', ddl: 'ALTER TABLE events ADD COLUMN IF NOT EXISTS recurring_start_date TEXT' },
  { name: 'recurring_end_date', ddl: 'ALTER TABLE events ADD COLUMN IF NOT EXISTS recurring_end_date TEXT' },
  { name: 'days_of_week', ddl: 'ALTER TABLE events ADD COLUMN IF NOT EXISTS days_of_week TEXT' },
  { name: 'parent_event_id', ddl: 'ALTER TABLE events ADD COLUMN IF NOT EXISTS parent_event_id INTEGER' },
];

/**
 * Asegura que la tabla `events` tenga las columnas de recurrencia.
 * Idempotente. No hace nada si `DATABASE_URL` no está (modo SQLite/dev).
 */
export async function ensureEventsSchema(
  log?: (message: string) => void
): Promise<string[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return [];

  // require perezoso: en modo SQLite (dev) no hay pool de Postgres.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const pg = require('./postgres-client');

  for (const column of EVENTS_SCHEMA_COLUMNS) {
    await pg.query(column.ddl);
    log?.(`[migrate:events] columna lista: ${column.name}`);
  }

  return EVENTS_SCHEMA_COLUMNS.map((c) => c.name);
}

/**
 * Asegura que la tabla `services` tenga todas las columnas que usa el código.
 * Idempotente. No hace nada si `DATABASE_URL` no está (modo SQLite/dev).
 *
 * @returns los nombres de las columnas que quedaron garantizadas.
 */
export async function ensureServicesSchema(
  log?: (message: string) => void
): Promise<string[]> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return [];

  // require perezoso: en modo SQLite (dev) no hay pool de Postgres.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const pg = require('./postgres-client');

  for (const column of SERVICES_SCHEMA_COLUMNS) {
    await pg.query(column.ddl);
    log?.(`[migrate:services] columna lista: ${column.name}`);
  }

  // Las filas viejas guardaban las fechas como DD/MM/AAAA en TEXT.
  // La app usa ISO (YYYY-MM-DD) en base, así que se normalizan.
  await normalizeServiceDates(pg, log);

  return SERVICES_SCHEMA_COLUMNS.map((c) => c.name);
}

/**
 * Normaliza `start_date` / `end_date` de DD/MM/AAAA a YYYY-MM-DD.
 * Sólo toca filas con ese formato exacto y fecha real (31/02 no cuenta).
 */
async function normalizeServiceDates(
  pg: { query: (text: string, params?: any[]) => Promise<any[]> },
  log?: (message: string) => void
): Promise<void> {
  const rows = await pg.query(
    `SELECT id, start_date, end_date FROM services
      WHERE start_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'
         OR end_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'`
  );

  for (const row of rows || []) {
    const start = toIsoDate(row.start_date);
    const end = toIsoDate(row.end_date);
    if (start === row.start_date && end === row.end_date) continue;
    await pg.query(
      `UPDATE services SET start_date = $1, end_date = $2 WHERE id = $3`,
      [start, end, row.id]
    );
    log?.(`[migrate:services] fechas normalizadas en servicio #${row.id}`);
  }
}

/** DD/MM/AAAA -> YYYY-MM-DD. Devuelve el original si no se puede convertir. */
export function toIsoDate(value: unknown): string {
  if (typeof value !== 'string') return value as any;
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return value;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return value; // fecha inexistente (31/02): no la tocamos
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
