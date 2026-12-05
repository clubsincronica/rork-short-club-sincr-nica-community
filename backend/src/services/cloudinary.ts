/**
 * Cliente de Cloudinary: CDN de imágenes de la app.
 *
 * POR QUÉ (DNR 87 + DNR 92): antes cada foto se guardaba como **data-URI en la
 * columna de Neon** ⇒ cada fetch en frío sacaba ~1,75 MB de la cuota de 5 GB
 * de network transfer del plan Free (techo ≈ 2.850 fotos/mes). Con Cloudinary
 * la base guarda **sólo la URL** y la imagen la sirve el CDN: Neon no
 * transfiere un solo byte de imagen.
 *
 * CONFIG (nunca en el repo; vive en las variables de entorno de Render):
 *   CLOUDINARY_CLOUD_NAME
 *   CLOUDINARY_API_KEY
 *   CLOUDINARY_API_SECRET
 * Si falta alguna, el módulo queda **deshabilitado** y las fotos se siguen
 * guardando como data-URI: la app nunca se rompe por esto.
 *
 * PARA CAMBIAR DE CUENTA (ej. una exclusiva para la app, separada de la que
 * usa el pipeline de shorts/meditaciones): se cambian las 3 variables de
 * entorno y se redesplega. No hay que tocar código ni re-migrar: las URLs ya
 * guardadas siguen sirviendo desde la cuenta vieja.
 *
 * La firma va con **Basic auth** (api_key:api_secret). NO hay que hand-rollear
 * el HMAC sha1: la API responde "Invalid Signature" (DNR 81).
 */
import { decodeDataUriImage, isDataUriImage, isPublicImageUrl } from './image-url';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export type ImageKind = 'event' | 'product' | 'avatar';

export interface UploadOptions {
  /** Carpeta del CDN (organiza la cuenta: club/events, club/products...). */
  folder?: string;
  /** Tipo de imagen: decide las transformaciones de entrega. */
  kind?: ImageKind;
}

/**
 * Config leída en cada llamada (no cacheada): así los tests pueden cambiar
 * las variables de entorno y un redeploy con otra cuenta no deja residuos.
 */
export function cloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export function isCloudinaryConfigured(): boolean {
  return cloudinaryConfig() !== null;
}

/**
 * Transformaciones de ENTREGA (no cambian el original guardado en Cloudinary):
 * el CDN recorta a un tamaño razonable, recomprime y sirve webp/avif según el
 * navegador. Una foto de 1,75 MB pasa a ~150-400 KB.
 */
const DELIVERY_TRANSFORM: Record<ImageKind, string> = {
  event: 'c_limit,w_1600,f_auto,q_auto',
  product: 'c_limit,w_1600,f_auto,q_auto',
  avatar: 'c_limit,w_400,h_400,f_auto,q_auto',
};

/** Inyecta las transformaciones de entrega en la URL del CDN. */
export function deliveryUrl(secureUrl: string, kind: ImageKind = 'event'): string {
  const transform = DELIVERY_TRANSFORM[kind] || DELIVERY_TRANSFORM.event;
  if (!secureUrl || !secureUrl.includes('/upload/')) return secureUrl;
  return secureUrl.replace('/upload/', `/upload/${transform}/`);
}

/**
 * Sube un binario a Cloudinary y devuelve la URL de entrega.
 * Lanza un error si la API responde algo distinto de 2xx.
 */
export async function uploadImageBuffer(
  buffer: Buffer,
  mime: string,
  options: UploadOptions = {}
): Promise<string> {
  const config = cloudinaryConfig();
  if (!config) {
    throw new Error('Cloudinary no está configurado (faltan variables de entorno)');
  }

  const form = new FormData();
  // Copia a un Uint8Array propio: `Buffer` es un ArrayBufferLike (pooled) y
  // TypeScript no lo acepta como BlobPart.
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  form.append('file', new Blob([bytes], { type: mime }), 'upload');
  if (options.folder) form.append('folder', options.folder);
  form.append('overwrite', 'false');
  form.append('resource_type', 'image');

  const auth = Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString('base64');
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}` },
      body: form,
    }
  );

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Cloudinary respondió ${response.status}: ${text.slice(0, 300)}`);
  }

  let payload: { secure_url?: string };
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('Cloudinary devolvió una respuesta que no es JSON');
  }
  if (!payload.secure_url) {
    throw new Error('Cloudinary no devolvió secure_url');
  }
  return deliveryUrl(payload.secure_url, options.kind);
}

/**
 * Sube una imagen embebida (data-URI) y devuelve su URL en el CDN.
 */
export async function uploadDataUriImage(
  dataUri: string,
  options: UploadOptions = {}
): Promise<string> {
  const decoded = decodeDataUriImage(dataUri);
  if (!decoded) throw new Error('La imagen embebida no es válida');
  return uploadImageBuffer(decoded.buffer, decoded.mime, options);
}

/**
 * Convierte un valor de imagen de la columna a una URL del CDN **si** es un
 * data-URI y Cloudinary está configurado.
 *
 * - `undefined`/`null` → se devuelven tal cual (la columna queda vacía).
 * - http(s) → se devuelve tal cual (ya está en otro host).
 * - data-URI + CDN configurado → se sube y se devuelve la URL.
 * - data-URI + CDN **sin** configurar → se devuelve el data-URI (comportamiento
 *   anterior: la foto se guarda en la base, como siempre).
 *
 * NUNCA lanza: si la subida falla se avisa por log y se conserva el valor
 * original, así una caída de Cloudinary no hace perder la foto.
 */
export async function externalizeImage(
  value: unknown,
  options: UploadOptions = {}
): Promise<unknown> {
  if (value === undefined || value === null) return value;
  if (isPublicImageUrl(value)) return value;
  if (!isDataUriImage(value)) return value;

  if (!isCloudinaryConfigured()) {
    // Sin CDN configurado se sigue como antes (data-URI en la columna).
    return value;
  }

  try {
    return await uploadDataUriImage(value, options);
  } catch (error: any) {
    console.error(
      `[cloudinary] no se pudo subir la imagen (${options.folder || 'sin carpeta'}): ${
        error?.message || error
      }. Se conserva el valor original.`
    );
    return value;
  }
}

/** Igual que `externalizeImage` pero para una lista de imágenes. */
export async function externalizeImageList(
  values: unknown[],
  options: UploadOptions = {}
): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const value of values) {
    out.push(await externalizeImage(value, options));
  }
  return out;
}
