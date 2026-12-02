/**
 * Fotos de eventos/productos guardadas en la base de datos.
 *
 * En Render Free no hay disco persistente (se borra en cada deploy) ni
 * subida a S3, así que la imagen se guarda como **data-URI en la columna**
 * (`events.image`, `products.images`). Para que `GET /api/events` no
 * devuelva todos los binarios, la serialización la reemplaza por una URL
 * pública que sirve `GET /api/events/:id/image`.
 */

/** Tipos de imagen que aceptamos subir. */
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

/** Tamaño máximo decodificado (~4MB). Un JPEG de 1600px ronda 300KB. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** Longitud máxima del data-URI que guardamos en la columna. */
const MAX_DATA_URI_LENGTH = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 128;

const DATA_URI_RE = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/;

/**
 * ¿El valor es una imagen embebida (data-URI)?
 */
export function isDataUriImage(value: unknown): value is string {
  return typeof value === 'string' && DATA_URI_RE.test(value.trim());
}

/**
 * ¿El valor es una URL http(s) ya servible por el front o la web?
 */
export function isPublicImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return v.startsWith('http://') || v.startsWith('https://');
}

/**
 * Convierte la imagen guardada en una URL pública.
 *
 * - data-URI → `${base}/api/${kind}/${id}/image`
 * - http(s)  → tal cual (ya la sirve otro host)
 * - otra cosa (vacío, ruta local `file://`, basura) → null
 *
 * `base` es la URL pública del backend (`API_BASE_URL` en Render).
 *
 * `index` es el índice de la imagen dentro del array (`products.images`):
 * el endpoint de productos es `/api/products/:id/image/:index`.
 */
export function publicImageUrl(
  kind: 'events' | 'products',
  id: number | string,
  value: unknown,
  base?: string,
  index?: number
): string | null {
  if (isPublicImageUrl(value)) return value.trim();
  if (!isDataUriImage(value)) return null;

  const root = (base ?? process.env.API_BASE_URL ?? '').replace(/\/+$/, '');
  if (!root) return null;
  return index === undefined
    ? `${root}/api/${kind}/${id}/image`
    : `${root}/api/${kind}/${id}/image/${index}`;
}

/**
 * Ruta RELATIVA del endpoint que sirve una imagen guardada.
 *
 * Se usa como fallback cuando no hay `API_BASE_URL` configurado: en vez de
 * devolver `null` (que hacía que la foto se perdiera en silencio) se devuelve
 * la ruta y el controller la absolutiza con el origen de la petición.
 */
export function imageEndpointPath(
  kind: 'events' | 'products',
  id: number | string,
  index?: number
): string {
  return index === undefined
    ? `/api/${kind}/${id}/image`
    : `/api/${kind}/${id}/image/${index}`;
}

/**
 * Origen público del backend según la petición.
 *
 * Detrás de Render/Proxy el protocolo real viene en `x-forwarded-proto`
 * (`app.set('trust proxy', true)` hace que `req.protocol` ya lo refleje,
 * pero lo leemos explícito por si el proxy no está configurado).
 */
export function requestOrigin(req: any): string {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim();
  const proto = forwardedProto || req?.protocol || 'https';
  const host =
    (typeof req?.get === 'function' ? req.get('host') : undefined) ||
    req?.headers?.host ||
    '';
  if (!host) return '';
  return `${proto}://${host}`;
}

/**
 * Convierte una URL relativa (`/api/...`) en absoluta usando el origen de la
 * petición. Las URLs http(s) se devuelven tal cual.
 */
export function absoluteImageUrl(origin: string, url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (!origin || !url.startsWith('/')) return url;
  return `${origin}${url}`;
}

/**
 * Decodifica un data-URI validando tipo y tamaño.
 *
 * Devuelve `{ mime, buffer }` o `null` si no es una imagen válida.
 */
export function decodeDataUriImage(
  value: unknown
): { mime: string; buffer: Buffer } | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > MAX_DATA_URI_LENGTH) return null;

  const match = trimmed.match(DATA_URI_RE);
  if (!match) return null;

  const mime = match[1] as (typeof ALLOWED_MIME)[number];
  if (!ALLOWED_MIME.includes(mime)) return null;

  // Los data-URI válidos no llevan saltos de línea; si los hay, los ignoramos
  // porque `base64` los tolera.
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64 || base64.length % 4 !== 0) return null;

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    return null;
  }

  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;

  // Rechazamos si el magic number no corresponde al mime declarado.
  if (!matchesMagicNumber(mime, buffer)) return null;

  return { mime, buffer };
}

/**
 * Chequeo mínimo de firma de archivo: evita guardar texto o HTML disfrazado
 * de imagen (el endpoint de servicio lo devolvería como `image/*`).
 */
function matchesMagicNumber(mime: string, buf: Buffer): boolean {
  const startsWith = (...bytes: number[]) =>
    buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

  switch (mime) {
    case 'image/jpeg':
      return startsWith(0xff, 0xd8, 0xff);
    case 'image/png':
      return startsWith(0x89, 0x50, 0x4e, 0x47);
    case 'image/gif':
      return startsWith(0x47, 0x49, 0x46, 0x38);
    case 'image/webp':
      return (
        buf.length >= 12 &&
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        buf.toString('ascii', 8, 12) === 'WEBP'
      );
    default:
      return false;
  }
}

/**
 * Extrae el binario de una imagen guardada en la columna.
 *
 * - data-URI → se decodifica
 * - http(s)  → `null` (hay que redirigir, no lo tenemos nosotros)
 */
export function storedImageBytes(
  value: unknown
): { mime: string; buffer: Buffer } | null {
  if (isDataUriImage(value)) return decodeDataUriImage(value);
  return null;
}
