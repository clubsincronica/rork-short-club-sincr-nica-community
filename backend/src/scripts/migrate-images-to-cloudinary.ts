/**
 * Migración de imágenes embebidas (data-URI) al CDN de Cloudinary (2026-12-05).
 *
 * POR QUÉ: las fotos se guardaban como data-URI dentro de la columna ⇒ cada
 * fetch en frío sacaba ~1,75 MB de la cuota de 5 GB/mes de network transfer de
 * Neon (DNR 87/DNR 92). Este script sube las imágenes que ya están guardadas
 * a Cloudinary y **deja en la base sólo la URL**: a partir de ahí Neon no
 * transfiere un solo byte de imagen.
 *
 * Qué migra:
 *   · `events.image`      → URL del CDN
 *   · `products.images`   → array de URLs del CDN
 *   · `users.avatar`      → URL del CDN
 *
 * Idempotente: las filas que ya tienen una URL http(s) se saltan, así que se
 * puede correr cuántas veces se quiera sin duplicar imágenes.
 *
 * CONFIG (en el entorno, nunca en el repo):
 *   DATABASE_URL=<la base nueva>
 *   CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
 *
 * Uso (desde backend/):
 *   npm run migrate:images:cdn
 *
 * El script se niega a correr contra la base VIEJA (agotada) o contra una base
 * que no sea la nueva: escribir en la base equivocada sería destructivo.
 */
import 'dotenv/config';
import { query, pool } from '../db/postgres-client';
import { isCloudinaryConfigured, uploadDataUriImage, deliveryUrl } from '../services/cloudinary';
import { isDataUriImage, isPublicImageUrl } from '../services/image-url';

/** Host de la base NUEVA (proyecto dark-cell-70503519). */
const NEW_NEON_HOST = 'ep-broad-grass-be68mw8b-pooler';
/** Host de la base VIEJA, agotada por cuota. Nunca escribir ahí. */
const OLD_NEON_HOST = 'ep-weathered-breeze-afhg974f';

interface Counters {
  migrated: number;
  skipped: number;
  failed: number;
}

function newCounters(): Counters {
  return { migrated: 0, skipped: 0, failed: 0 };
}

/**
 * Sube una imagen embebida y devuelve la URL del CDN.
 * `null` si no había nada que subir o si ya era una URL.
 */
async function migrateOne(
  value: unknown,
  kind: 'event' | 'product' | 'avatar',
  folder: string,
  counters: Counters
): Promise<string | null> {
  if (!value) {
    counters.skipped++;
    return null;
  }
  if (isPublicImageUrl(value)) {
    counters.skipped++;
    return null;
  }
  if (!isDataUriImage(value)) {
    counters.skipped++;
    return null;
  }
  try {
    const url = await uploadDataUriImage(value as string, { kind, folder });
    counters.migrated++;
    return url;
  } catch (error: any) {
    counters.failed++;
    console.error(`  ! no se pudo subir (${kind}): ${error?.message || error}`);
    return null;
  }
}

async function migrateEvents(counters: Counters): Promise<void> {
  const rows = (await query(
    `SELECT id, title, image FROM events WHERE image IS NOT NULL AND image <> '' ORDER BY id`
  )) as Array<{ id: number; title: string; image: string }>;

  console.log(`[cdn] eventos con imagen: ${rows.length}`);
  for (const row of rows) {
    const url = await migrateOne(row.image, 'event', 'club/events', counters);
    if (!url) continue;
    await query(`UPDATE events SET image = $2, updated_at = NOW() WHERE id = $1`, [
      row.id,
      url,
    ]);
    console.log(`  evento #${row.id} "${row.title}" → ${url}`);
  }
}

async function migrateProducts(counters: Counters): Promise<void> {
  const rows = (await query(
    `SELECT id, title, images FROM products WHERE images IS NOT NULL AND images <> '' ORDER BY id`
  )) as Array<{ id: number; title: string; images: string }>;

  console.log(`[cdn] productos con imágenes: ${rows.length}`);
  for (const row of rows) {
    let parsed: unknown[] = [];
    try {
      const raw = typeof row.images === 'string' ? JSON.parse(row.images) : row.images;
      if (Array.isArray(raw)) parsed = raw;
    } catch {
      console.error(`  ! producto #${row.id}: images no es JSON válido, se saltea`);
      counters.failed++;
      continue;
    }

    const urls: string[] = [];
    let changed = false;
    for (const image of parsed) {
      const url = await migrateOne(image, 'product', 'club/products', counters);
      if (url) {
        urls.push(url);
        changed = true;
      } else {
        urls.push(typeof image === 'string' ? image : '');
      }
    }
    if (!changed) continue;
    await query(`UPDATE products SET images = $2, updated_at = NOW() WHERE id = $1`, [
      row.id,
      JSON.stringify(urls),
    ]);
    console.log(`  producto #${row.id} "${row.title}" → ${urls.length} imagen(es) en el CDN`);
  }
}

async function migrateAvatars(counters: Counters): Promise<void> {
  const rows = (await query(
    `SELECT id, name, avatar FROM users WHERE avatar IS NOT NULL AND avatar <> '' ORDER BY id`
  )) as Array<{ id: number; name: string; avatar: string }>;

  console.log(`[cdn] usuarios con avatar: ${rows.length}`);
  for (const row of rows) {
    const url = await migrateOne(row.avatar, 'avatar', 'club/avatars', counters);
    if (!url) continue;
    await query(`UPDATE users SET avatar = $2, updated_at = NOW() WHERE id = $1`, [
      row.id,
      url,
    ]);
    console.log(`  usuario #${row.id} "${row.name}" → ${url}`);
  }
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    throw new Error(
      'Falta DATABASE_URL. Uso: DATABASE_URL="<url nueva>" npm run migrate:images:cdn'
    );
  }
  if (databaseUrl.includes(OLD_NEON_HOST)) {
    throw new Error(
      'DATABASE_URL apunta a la base VIEJA (cuota agotada). Abortando: no se escribe ahí.'
    );
  }
  if (!databaseUrl.includes(NEW_NEON_HOST)) {
    throw new Error(
      `DATABASE_URL no corresponde a la base nueva (${NEW_NEON_HOST}). Abortando por seguridad.`
    );
  }
  if (!isCloudinaryConfigured()) {
    throw new Error(
      'Faltan CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET.'
    );
  }
  console.log(`[cdn] Base destino: ${NEW_NEON_HOST}`);

  const counters = newCounters();

  await migrateEvents(counters);
  await migrateProducts(counters);
  await migrateAvatars(counters);

  // Verificación: no debe quedar ningún data-URI en las columnas de imagen.
  const leftovers = (await query(
    `SELECT
       (SELECT COUNT(*)::int FROM events WHERE image LIKE 'data:%') AS events,
       (SELECT COUNT(*)::int FROM products WHERE images LIKE '%data:%') AS products,
       (SELECT COUNT(*)::int FROM users WHERE avatar LIKE 'data:%') AS users`
  )) as Array<{ events: number; products: number; users: number }>;

  console.log('\n=== RESUMEN ===');
  console.log(`  migradas: ${counters.migrated}`);
  console.log(`  saltadas (ya eran URL o vacías): ${counters.skipped}`);
  console.log(`  fallidas: ${counters.failed}`);
  console.log(
    `  data-URI que quedan: eventos=${leftovers[0]?.events ?? '?'} productos=${
      leftovers[0]?.products ?? '?'
    } usuarios=${leftovers[0]?.users ?? '?'}`
  );
  console.log(`  (transformaciones de entrega: ${deliveryUrl('https://res.cloudinary.com/x/image/upload/a.jpg')})`);
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('[cdn] ERROR:', error?.message || error);
    try {
      await pool.end();
    } catch {
      /* ignore */
    }
    process.exit(1);
  });
