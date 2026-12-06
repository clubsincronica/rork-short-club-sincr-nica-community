/**
 * Repoblado de la base NUEVA de Neon (2026-12-05).
 *
 * Por qué existe: el 04/12/2026 la cuota de la cuenta vieja de Neon se agotó
 * y el backend de producción quedó devolviendo 500 en todo lo que toca la DB.
 * Se creó un proyecto nuevo (`dark-cell-70503519`, branch `production`) que
 * arranca VACÍA: `initializeDatabase()` sólo crea el schema (y siembra
 * `commission_rate = 0.05`). Este script repuebla lo esencial.
 *
 * Lo que repuebla (confirmado por Mati el 05/12: "solo eventos microcosmos"):
 *   · los 8 usuarios reales que se veían en Comunidad, con sus IDs originales;
 *   · evento #26 "Travesía Sonora - miCroCósmos 1" (con la foto) y
 *     #33 "Travesia Sonora - miCroCòsmos Ii" (la foto se perdió);
 *   · `platform_settings.commission_rate = 0.02`.
 *
 * Lo que NO repuebla (Mati: "no queremos ni lámpara ni soft opening ni
 * cumple... solo eventos microcosmos"): producto "Lámpara Industrial",
 * eventos #2 "Soft Opening" y #11 "Cumple", servicio #1 "Massahesssss
 * Shiatsu". Tampoco reservas ni transacciones (quedaron sin pagar y apuntan
 * a fechas ya pasadas).
 *
 * IDs conservados a propósito: los links que Mati ya compartió
 * (`/event-detail?eventId=26`) siguen funcionando.
 *
 * Idempotente: todos los INSERT son `ON CONFLICT (id) DO UPDATE`, así que se
 * puede correr cuántas veces se quiera sobre la misma base.
 *
 * Uso (desde backend/):
 *   DATABASE_URL="<url nueva>" npm run seed:neon
 *
 * El script se niega a correr contra la URL vieja: un UPDATE sobre la base
 * agotada no sirve de nada y sobre una base equivocada sería destructivo.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcrypt';
import { initializeDatabase } from '../models/database-sqljs';
import { query } from '../db/postgres-client';
import { isPublicImageUrl } from '../services/image-url';

/** Host de la base NUEVA (proyecto dark-cell-70503519). */
const NEW_NEON_HOST = 'ep-broad-grass-be68mw8b-pooler';
/** Host de la base VIEJA, agotada por cuota. Nunca escribir ahí. */
const OLD_NEON_HOST = 'ep-weathered-breeze-afhg974f';

/**
 * Hash de `Ballymote1` para Mati (id 2). Verificado con bcrypt.compare
 * antes de guardarlo: los hashes originales no se pudieron extraer de la
 * base agotada, así que todos los usuarios vuelven con contraseña nueva.
 */
const MATI_PASSWORD_HASH =
  '$2b$10$HATB6n69eyuOfrSDO9SkMe28RfvX18N0XeUCLkgv7cs2KXzEzrid6';

/** Contraseña de todos los demás usuarios (patrón de reset-all-passwords). */
const DEFAULT_PASSWORD = 'password123';

/**
 * Usuarios reales que se veían en Comunidad (03/12, barrido con guardia):
 * Eu Larra, eu.larra, eularra, machimagis, Marta de la Llosa, Matias Cazeaux,
 * Tomas De La Llosa y Tomas Llosa. Los otros 15 de la base vieja eran
 * probes/healthchecks/E2E y NO se restauran.
 */
const USERS: Array<{
  id: number;
  email: string;
  name: string;
  role: 'user' | 'superuser';
  createdAt: string;
  passwordHash?: string;
  bio?: string;
  location?: string;
  interests?: string;
}> = [
  {
    id: 1,
    email: 'tom_weasley@hotmail.com',
    name: 'Tomas De La Llosa',
    role: 'user',
    createdAt: '2025-12-16 22:43:28',
  },
  {
    id: 2,
    email: 'matias.cazeaux@gmail.com',
    name: 'Matias Cazeaux',
    role: 'superuser',
    createdAt: '2025-12-16 22:43:28',
    passwordHash: MATI_PASSWORD_HASH,
    // Perfil real de Mati, sacado de su propia caché de navegador
    // (storage.json -> currentUser).
    bio:
      'Fundador de Sincrónica Community, apasionado por crear espacios de conexión consciente.',
    location: 'Mar del Plata, Argentina',
    interests: '["EcstaticDance"]',
  },
  {
    id: 3,
    email: 'eu.larra@gmail.com',
    name: 'Eu Larra',
    role: 'superuser',
    createdAt: '2025-12-16 22:43:29',
  },
  {
    id: 20,
    email: 'eularra@gmail.com',
    name: 'eularra',
    role: 'user',
    createdAt: '2026-04-06 01:35:22',
  },
  {
    id: 21,
    email: 'eu.larra@gmail.come',
    name: 'eu.larra',
    role: 'user',
    createdAt: '2026-06-30 23:37:36',
  },
  {
    id: 22,
    email: 'machimagis@gmail.com',
    name: 'machimagis',
    role: 'user',
    createdAt: '2026-07-01 00:10:38',
  },
  {
    id: 28,
    email: 'marta.delallosa@gmail.com',
    name: 'Marta de la Llosa',
    role: 'user',
    createdAt: '2026-11-29 23:13:12',
  },
  {
    id: 37,
    email: 'tom_weasley@gmail.com',
    name: 'Tomas Llosa',
    role: 'user',
    createdAt: '2026-12-02 11:43:51',
  },
];

/**
 * Los dos eventos de la serie "Travesía Sonora - miCroCósmos".
 *
 * Textos ya corregidos: el dump de la base vieja guardaba los bytes UTF-8
 * leídos como CP437 (mojibake). Se transcribieron acá ya en UTF-8.
 *
 * Fechas = último estado de la base vieja (dump 04/12 19:22), no las del
 * primer dump: Mati las reprogramó.
 */
const EVENTS = [
  {
    id: 26,
    provider_id: 2,
    title: 'Travesía Sonora - miCroCósmos 1',
    description:
      'Caminata consciente, breathwork y recorrido con descansos y momentos de conexión y meditación.\n' +
      'El objetivo es conectar con la respiración y el cuerpo en movimiento, aprovechando el aislamiento momentáneo con auriculares RF, donde la conexión se abre más allá del habla y del verbo.\n' +
      'Sentir, respirar, percibir, moverse y conectar hacia adentro.',
    category: 'meditation',
    start_time: '09:00',
    end_time: '10:30',
    date: '2026-12-09',
    location: 'Alvarado 0, Parque San Martín, Mar del Plata.',
    is_online: false,
    max_participants: 10,
    current_participants: 0,
    price: 15000,
    tags: '[]',
    status: 'upcoming',
    latitude: null,
    longitude: null,
    meeting_point: null,
    include_location_in_email: true,
    created_at: '2026-11-30 19:04:58.439',
    updated_at: '2026-12-02 04:21:52.542',
  },
  {
    id: 33,
    provider_id: 2,
    // Sin descripción y sin foto: no quedaron en ningún dump ni en la caché
    // del navegador (sólo el largo de la imagen). Se dejan vacías y se avisa
    // a Mati para que las complete desde Mi Tablero.
    title: 'Travesia Sonora - miCroCòsmos Ii',
    description: null,
    category: 'meditation',
    start_time: '09:00',
    end_time: '10:00',
    date: '2026-12-07',
    location: 'Parque San Martin, Mar del PLata',
    is_online: false,
    max_participants: 10,
    current_participants: 0,
    price: 15000,
    tags: '[]',
    status: 'upcoming',
    latitude: null,
    longitude: null,
    meeting_point: null,
    include_location_in_email: true,
    created_at: '2026-12-02 03:23:00.044',
    updated_at: '2026-12-02 04:23:33.430',
  },
];

/** Tasa de comisión real de la base vieja (la del schema es 0.05). */
const COMMISSION_RATE = '0.02';

/**
 * Columnas de contenido de `events` que la app permite editar (título,
 * precio, ubicación, categoría, horarios, cupos, geo…). En una re-corrida
 * del seed sobre una base VIVA no se pisan: sólo se rellena con el valor
 * sembrado lo que esté vacío. Foto y descripción ya tenían este criterio.
 * `created_at`/`updated_at` van incluidos para no atrasar marcas de tiempo.
 */
const PRESERVE_EVENT_COLS = [
  'title', 'category', 'start_time', 'end_time', 'date', 'location',
  'is_online', 'max_participants', 'current_participants', 'price',
  'tags', 'status', 'latitude', 'longitude', 'meeting_point',
  'include_location_in_email', 'created_at', 'updated_at',
] as const;

/**
 * Ruta de la foto del evento #26.
 *
 * `npm run build` no copia archivos no-TS a `dist/`, así que se buscan las
 * dos variantes: corriendo desde `src/scripts` (ts-node) y desde
 * `dist/scripts` (build).
 */
function locateEvent26Image(): string | null {
  const candidates = [
    path.join(__dirname, 'seed-assets', 'event-26.jpg'),
    path.join(__dirname, '..', '..', 'src', 'scripts', 'seed-assets', 'event-26.jpg'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/** INSERT idempotente que conserva el ID original. */
async function upsert(
  table: string,
  row: Record<string, unknown>
): Promise<void> {
  const cols = Object.keys(row);
  const placeholders = cols.map((_, i) => '$' + (i + 1)).join(', ');
  const updates = cols
    .filter((c) => c !== 'id')
    .map((c) => `${c} = EXCLUDED.${c}`)
    .join(', ');
  await query(
    `INSERT INTO ${table} (${cols.join(', ')})
     VALUES (${placeholders})
     ON CONFLICT (id) DO UPDATE SET ${updates}`,
    cols.map((c) => row[c])
  );
}

/**
 * Deja cada secuencia `tabla_id_seq` en `MAX(id)` para que el próximo INSERT
 * sin ID no choque con los IDs que acabamos de sembrar.
 */
async function resetSequences(): Promise<string[]> {
  const done: string[] = [];
  const seqs = await query(
    `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'`
  );
  for (const row of seqs as Array<{ sequencename: string }>) {
    const match = row.sequencename.match(/^(.+)_id_seq$/);
    if (!match) continue;
    const table = match[1];
    try {
      await query(
        `SELECT setval(
           pg_get_serial_sequence($1, 'id'),
           GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${table}), 1)
         )`,
        [table]
      );
      done.push(row.sequencename);
    } catch (e: any) {
      // Tabla sin columna `id` (o sin secuencia): no es un error.
      console.log(`  (skip ${row.sequencename}: ${e?.message || e})`);
    }
  }
  return done;
}

async function main(): Promise<void> {
  // --- Guardia: que la URL apunte a la base NUEVA. ---
  const databaseUrl = process.env.DATABASE_URL || '';
  if (!databaseUrl) {
    throw new Error(
      'Falta DATABASE_URL. Uso: DATABASE_URL="<url nueva>" npm run seed:neon'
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
  console.log(`[seed] Base destino: ${NEW_NEON_HOST}`);

  // 1) Schema completo (users/events/services/platform_settings/...).
  await initializeDatabase();
  console.log('[seed] initializeDatabase() OK');

  // 2) Usuarios (IDs originales, contraseña nueva).
  const genericHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
  // Re-corrida sobre una base viva: conservar el perfil que cada quien
  // editó en la app (nombre, bio, ubicación, interesos) y no atrasar su
  // `updated_at`. Credenciales y rol sí se reponen a los valores del seed:
  // eso es exactamente lo que un restore debe garantizar.
  const existingUsers = new Map<number, Record<string, unknown>>();
  const existingUserRows = (await query(
    `SELECT id, name, bio, location, interests, updated_at FROM users WHERE id IN (${USERS.map((u) => u.id).join(', ')})`
  )) as Array<Record<string, unknown>>;
  for (const r of existingUserRows) existingUsers.set(Number(r.id), r);
  for (const u of USERS) {
    const row: Record<string, unknown> = {
      id: u.id,
      email: u.email,
      password_hash: u.passwordHash || genericHash,
      name: u.name,
      bio: u.bio || null,
      location: u.location || null,
      interests: u.interests || null,
      is_host: 0,
      role: u.role,
      created_at: u.createdAt,
      updated_at: u.createdAt,
    };
    const existing = existingUsers.get(u.id);
    if (existing) {
      for (const col of ['name', 'bio', 'location', 'interests', 'updated_at']) {
        const v = existing[col];
        if (v !== null && v !== undefined && v !== '') row[col] = v;
      }
    }
    await upsert('users', row);
    console.log(`  usuario #${u.id} ${u.email} (${u.role})`);
  }

  // 3) Eventos microcosmos (#26 con foto, #33 sin foto).
  const imagePath = locateEvent26Image();
  const event26Image = imagePath
    ? 'data:image/jpeg;base64,' +
      fs.readFileSync(imagePath).toString('base64')
    : null;
  if (!event26Image) {
    throw new Error(
      'No se encontró seed-assets/event-26.jpg: sin foto no se siembra el evento #26.'
    );
  }

  // Si la foto del #26 ya está en el CDN (URL http(s)), NO se vuelve a
  // guardar como data-URI: re-sembrar no debe devolver la imagen a Neon
  // (DNR 87/DNR 92 — la foto en la base es lo que quema la cuota).
  // Igual criterio para la descripción: si ya hay una, se conserva (el 06/12
  // Mati restauró foto y descripción del #33 por la app).
  // Todo el contenido de la fila, no sólo foto/descripción: en una
  // re-corrida sobre una base viva hay que conservar lo que Mati editó
  // desde la app (título, precio, ubicación, horarios, cupos…).
  const currentRows = (await query(
    `SELECT id, image, description, title, category, start_time, end_time, date,
            location, is_online, max_participants, current_participants, price,
            tags, status, latitude, longitude, meeting_point,
            include_location_in_email, created_at, updated_at
     FROM events WHERE id IN (26, 33)`
  )) as Array<Record<string, unknown>>;
  const currentById = new Map<number, Record<string, unknown>>();
  for (const row of currentRows) {
    currentById.set(Number(row.id), row);
  }
  const existingImage26 = (currentById.get(26)?.image as string | null) ?? null;
  const keepExternalImage26 = isPublicImageUrl(existingImage26);
  if (keepExternalImage26) {
    console.log(`[seed] evento #26 ya tiene la foto en el CDN: ${existingImage26}`);
  }

  for (const ev of EVENTS) {
    const row: Record<string, unknown> = { ...ev };
    const current = currentById.get(ev.id);

    // Re-corrida sobre una base viva: el contenido real manda. El 06/12
    // Mati renombró los dos eventos, les puso precio $16.000 y configuró
    // la recurrencia desde la app — un upsert ciego volvería todo al
    // estado del dump del 04/12. El seed sólo rellena vacíos.
    if (current) {
      for (const col of PRESERVE_EVENT_COLS) {
        const v = current[col];
        if (v !== null && v !== undefined && v !== '') row[col] = v;
      }
    }

    // Foto: si ya está en el CDN, se conserva; si no, se siembra el valor del seed.
    if (ev.id === 26) row.image = keepExternalImage26 ? existingImage26 : event26Image;
    else if (current && isPublicImageUrl(current.image as string | null)) row.image = current.image;
    else row.image = null;

    // Descripción: si ya hay una, se conserva (no pisar contenido real).
    const existingDescription = current?.description as string | null;
    if (existingDescription && existingDescription.trim()) {
      row.description = existingDescription;
    }
    await upsert('events', row);
    console.log(
      `  evento #${ev.id} "${ev.title}" ${ev.date} (foto: ${
        row.image ? `${(row.image as string).length} chars` : 'no'
      })`
    );
  }

  // 4) initializeDatabase() siembra commission_rate = 0.05 con
  //    ON CONFLICT DO NOTHING: hay que UPDATEARlo a la tasa real.
  await query(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES ('commission_rate', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [COMMISSION_RATE]
  );
  console.log(`[seed] commission_rate = ${COMMISSION_RATE}`);

  // 5) Secuencias al día para los próximos INSERT.
  const seqs = await resetSequences();
  console.log(`[seed] secuencias ajustadas: ${seqs.join(', ') || '(ninguna)'}`);

  // 6) Verificación final.
  const users = (await query(`SELECT COUNT(*)::int AS n FROM users`)) as Array<{
    n: number;
  }>;
  const events = (await query(
    `SELECT id, title, date, length(image) AS img_len FROM events ORDER BY id`
  )) as Array<{ id: number; title: string; date: string; img_len: number | null }>;
  const commission = (await query(
    `SELECT value FROM platform_settings WHERE key = 'commission_rate'`
  )) as Array<{ value: string }>;

  console.log('\n=== VERIFICACIÓN ===');
  console.log(`  users = ${users[0]?.n} (esperados ${USERS.length})`);
  for (const e of events) {
    console.log(`  evento #${e.id} ${e.date} img=${e.img_len ?? 0} "${e.title}"`);
  }
  console.log(`  commission_rate = ${commission[0]?.value}`);
  console.log(`  products = ${(await query(`SELECT COUNT(*)::int AS n FROM products`))[0].n} (esperado 0)`);
  console.log(`  services = ${(await query(`SELECT COUNT(*)::int AS n FROM services`))[0].n} (esperado 0)`);

  // `>=` y no `===`: los usuarios pueden crearse por la app después del seed
  // (el 06/12 había 9: los 8 sembrados + Leandro, id 39). Lo que importa es
  // que estén los 8 originales, no que no haya nadie más.
  // `rootsOk` en vez de `events.length === 2` (DNR 94): desde el 06/12 la
  // base tiene las dos series MATERIALIZADAS por la edición desde la app
  // (28 filas: 9 miércoles + 19 lunes/viernes) — un conteo exacto haría
  // tronar un re-seed perfectamente sano. Lo que importa es que existan
  // las dos raíces (#26 y #33) con su contenido.
  const rootsOk = [26, 33].every((id) => events.some((e) => e.id === id));
  const ok =
    users[0]?.n >= USERS.length &&
    rootsOk &&
    commission[0]?.value === COMMISSION_RATE;
  if (!ok) throw new Error('La verificación no cerró: revisar arriba.');

  console.log('\n[seed] OK. Base nueva repoblada.');
  process.exit(0);
}

main().catch((error) => {
  console.error('\n[seed] FALLÓ:', error?.message || error);
  process.exit(1);
});
