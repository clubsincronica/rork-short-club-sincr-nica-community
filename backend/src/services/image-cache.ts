/**
 * Caché en memoria de las fotos de eventos ya decodificadas.
 *
 * `GET /api/events/:id/image` lee la columna `image` (un data-URI de hasta
 * ~4 MB decodificados) en CADA petición en frío. Cada lectura cuesta
 * transferencia saliente de Neon, que en el plan Free es de **5 GB por
 * proyecto al mes** (DNR 87/DNR 88): la foto del evento #26 pesa 1,75 MB
 * ⇒ ~2.850 cargas en frío por mes como techo teórico si todo el egress
 * fuera esa foto.
 *
 * Esta caché evita repetir el SELECT + el base64-decode mientras la foto
 * no cambie:
 *
 *  - **TTL** (`IMAGE_CACHE_TTL_MS`, por defecto 10 min): acota la
 *    staleness ante cambios hechos FUERA del proceso (scripts de seed,
 *    consola de Neon); un deploy también la vacía (el proceso es nuevo).
 *  - **Invalidación explícita**: los handlers de POST/PUT/DELETE de
 *    eventos la vacían al terminar la mutación.
 *  - **Cap de entradas** (`IMAGE_CACHE_MAX`, por defecto 8): techo de
 *    memoria ~8 × 4 MB = 32 MB como máximo absoluto (con la foto real
 *    de 1,75 MB serían ~14 MB). Evicción LRU: se toca una entrada y
 *    pasa al final de la cola.
 *
 * No se cachean 404 ni redirecciones: sólo binarios ya validados
 * (el endpoint sólo llama a `setCachedImage` después de que
 * `storedImageBytes` devolvió un buffer con su magic number ok).
 */

export interface CachedImage {
  mime: string;
  buffer: Buffer;
  storedAt: number;
}

/** TTL por defecto: 10 minutos. */
export const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000;

/** Entradas máximas por defecto (LRU). */
export const IMAGE_CACHE_MAX_ENTRIES = 8;

/** `undefined` = usar el default; un valor inválido también. */
function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

const TTL_MS = intFromEnv('IMAGE_CACHE_TTL_MS', IMAGE_CACHE_TTL_MS);
const MAX_ENTRIES = intFromEnv('IMAGE_CACHE_MAX', IMAGE_CACHE_MAX_ENTRIES);

/**
 * Mapa con orden de inserción = orden LRU: al leer/reescribir se
 * deletea y vuelve a setear la clave, que queda última; para eviccionar
 * se borra el primer key (`cache.keys().next().value`).
 */
const cache = new Map<number, CachedImage>();

/**
 * Devuelve la foto en caché si existe y no venció; si venció la borra.
 * Al acertar, reubica la entrada al final (política LRU).
 */
export function getCachedImage(id: number): CachedImage | null {
  const entry = cache.get(id);
  if (!entry) return null;
  if (Date.now() - entry.storedAt > TTL_MS) {
    cache.delete(id);
    return null;
  }
  cache.delete(id);
  cache.set(id, entry);
  return entry;
}

/** Guarda una foto ya decodificada y validada, respetando el cap LRU. */
export function setCachedImage(id: number, mime: string, buffer: Buffer): void {
  cache.delete(id);
  cache.set(id, { mime, buffer, storedAt: Date.now() });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Vacia la caché (o sólo la entrada `id` si se pasa).
 * Los handlers de eventos la llaman tras crear/editar/borrar.
 */
export function invalidateImageCache(id?: number): void {
  if (id === undefined) cache.clear();
  else cache.delete(id);
}

/** Tamaño actual — para tests y diagnóstico. */
export function imageCacheSize(): number {
  return cache.size;
}
