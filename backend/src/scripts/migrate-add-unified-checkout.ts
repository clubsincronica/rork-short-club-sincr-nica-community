import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL || '';

if (!connectionString) {
    console.error('❌ DATABASE_URL not set. Cannot run migration.');
    process.exit(1);
}

const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false }
});

/**
 * Checkout unificado: una sola tabla (`reservations`) para eventos, servicios,
 * productos y alojamiento.
 *
 * - `lodging_id`: referencia al alojamiento reservado (FK opcional: la tabla
 *   `lodging` puede no existir en bases viejas).
 * - `item_*`: snapshot genérico del ítem comprado (título, fecha, hora, lugar)
 *   para que el email, el panel del proveedor y la app no dependan de la tabla
 *   `events`.
 * - `unit_price`: precio unitario real (el total es `unit_price × cantidad`).
 *
 * El script es idempotente: se puede correr las veces que haga falta.
 */
async function migrate() {
    const client = await pool.connect();

    try {
        console.log('🔄 Starting database migration: unified checkout...');

        // ── Snapshot genérico del ítem ────────────────────────────────────
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_type TEXT`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_title TEXT`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_date DATE`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_end_date DATE`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_time TEXT`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS item_location TEXT`);
        await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS unit_price DECIMAL(10,2)`);
        console.log('✅ reservations: item_type, item_title, item_date, item_end_date, item_time, item_location, unit_price ready');

        // ── Alojamiento ───────────────────────────────────────────────────
        // La FK sólo se agrega si la tabla `lodging` existe (puede faltar en
        // bases viejas): el checkout de alojamiento necesita la columna, no
        // necesariamente la restricción.
        const lodgingTable = await client.query(`SELECT to_regclass('public.lodging') AS ref`);
        if (lodgingTable.rows[0]?.ref) {
            await client.query(
                `ALTER TABLE reservations ADD COLUMN IF NOT EXISTS lodging_id INTEGER REFERENCES lodging(id) ON DELETE SET NULL`
            );
            console.log('✅ reservations: lodging_id ready (FK → lodging)');
        } else {
            await client.query(`ALTER TABLE reservations ADD COLUMN IF NOT EXISTS lodging_id INTEGER`);
            console.log('⚠️  table "lodging" not found: lodging_id added without FK');
        }

        // ── Backfill de las reservas existentes ───────────────────────────
        // Las reservas viejas sólo tienen `event_id`: se completa el snapshot
        // con los datos del evento para que el email y la app no queden vacíos.
        await client.query(`
            UPDATE reservations r
               SET item_type = 'event',
                   item_title = COALESCE(r.item_title, e.title),
                   item_date = COALESCE(r.item_date, NULLIF(e.date, '')::date),
                   item_time = COALESCE(r.item_time, e.start_time),
                   item_location = COALESCE(r.item_location, e.location),
                   unit_price = COALESCE(
                       r.unit_price,
                       e.price,
                       CASE WHEN r.number_of_spots > 0
                            THEN r.total_price / r.number_of_spots
                            ELSE r.total_price
                       END
                   )
              FROM events e
             WHERE r.event_id = e.id
               AND (r.item_title IS NULL OR r.item_type IS NULL OR r.unit_price IS NULL)
        `);
        console.log('✅ reservations: backfill de los eventos listos');

        // Reservas huérfanas (sin evento): al menos el tipo y el precio unitario.
        await client.query(`
            UPDATE reservations
               SET item_type = COALESCE(item_type, 'reservation'),
                   item_title = COALESCE(item_title, 'Reserva #' || id),
                   unit_price = COALESCE(
                       unit_price,
                       CASE WHEN number_of_spots > 0
                            THEN total_price / number_of_spots
                            ELSE total_price
                       END
                   )
             WHERE item_title IS NULL OR unit_price IS NULL
        `);
        console.log('✅ reservations: backfill de las reservas huérfanas listo');

        console.log('🎉 Migration completed successfully!');
    } catch (error) {
        console.error('❌ Migration failed:', error);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

migrate().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
