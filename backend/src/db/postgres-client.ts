import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL || '';

/**
 * ¿El servidor acepta conexiones en claro?
 *
 * El backend fuerza TLS porque en producción la base es Neon (que exige
 * `sslmode=require`). Pero hay Postgres locales (desarrollo, pruebas
 * automatizadas, PGlite) que NO soportan TLS: ahí, forzar SSL rompe la
 * conexión con "The server does not support SSL connections".
 *
 * Por eso se respeta el `sslmode` de la URL: si dice `disable`, se conecta
 * en claro. En producción la URL de Neon no lo dice => comportamiento intacto.
 */
const sslDisabled = /sslmode\s*=\s*disable/i.test(connectionString);

if (!connectionString) {
  // eslint-disable-next-line no-console
  console.warn('Postgres connection string (DATABASE_URL) not set. Postgres client will be inactive.');
}

/**
 * Tope de conexiones del pool.
 *
 * Por defecto `pg` abre hasta 10 conexiones. En Render + Neon eso puede
 * agotar el límite de conexiones del plan y dejar requests colgados. Con
 * `DATABASE_POOL_MAX` se puede bajar (o subir) sin tocar el código.
 * Además sirve para las pruebas locales contra PGlite, que sólo tolera una
 * conexión a la vez.
 */
const poolMax = Number(process.env.DATABASE_POOL_MAX);
const maxConnections = Number.isFinite(poolMax) && poolMax > 0 ? poolMax : undefined;

export const pool = new Pool({
  connectionString: connectionString || undefined,
  // Railway requires SSL for PostgreSQL connections
  ssl: connectionString && !sslDisabled ? { rejectUnauthorized: false } : undefined,
  ...(maxConnections ? { max: maxConnections } : {})
});

export const query = async (text: string, params?: any[]) => {
  if (!connectionString) throw new Error('DATABASE_URL not set');
  const client = await pool.connect();
  try {
    const res = await client.query(text, params);
    return res.rows;
  } finally {
    client.release();
  }
};

export const getPool = () => pool;

export default { query, getPool };
