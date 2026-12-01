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
 * Punto de encuentro + Google Maps en el email de confirmación.
 *
 * - latitude/longitude: coordenadas geocodificadas desde `events.location`
 *   (Nominatim, gratis). Permiten armar el link y la imagen estática del mapa.
 * - meeting_point: aclaración textual ("frente a la puerta del parque").
 * - include_location_in_email: toggle por evento para NO filtrar la
 *   ubicación en el correo de confirmación.
 */
async function migrate() {
    const client = await pool.connect();

    try {
        console.log('🔄 Starting database migration: event meeting point...');

        await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS latitude DECIMAL(10,7)`);
        await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS longitude DECIMAL(10,7)`);
        await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS meeting_point TEXT`);
        await client.query(`ALTER TABLE events ADD COLUMN IF NOT EXISTS include_location_in_email BOOLEAN DEFAULT true`);

        console.log('✅ events: latitude, longitude, meeting_point, include_location_in_email ready');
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
