/**
 * Fotos de eventos/productos guardadas en la columna (data-URI) y servidas
 * desde una URL pública.
 */
import {
  MAX_IMAGE_BYTES,
  decodeDataUriImage,
  isDataUriImage,
  isPublicImageUrl,
  publicImageUrl,
  storedImageBytes,
} from '../services/image-url';

/** JPEG mínimo válido (SOI + fin). */
const JPEG_DATA_URI = `data:image/jpeg;base64,${Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]).toString('base64')}`;

/** PNG mínimo válido (firma + IEND). */
const PNG_DATA_URI = `data:image/png;base64,${Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString('base64')}`;

beforeAll(() => {
  process.env.API_BASE_URL = 'https://clubsincronica-backend.onrender.com';
});

describe('publicImageUrl', () => {
  it('convierte un data-URI en una URL pública del backend', () => {
    expect(publicImageUrl('events', 42, JPEG_DATA_URI)).toBe(
      'https://clubsincronica-backend.onrender.com/api/events/42/image'
    );
  });

  it('arma la URL de una imagen de producto en su índice', () => {
    expect(publicImageUrl('products', 7, PNG_DATA_URI, 'https://api.example.com')).toBe(
      'https://api.example.com/api/products/7/image'
    );
  });

  it('deja tal cual una URL http(s) ya servible', () => {
    const url = 'https://cdn.example.com/foto.jpg';
    expect(publicImageUrl('events', 1, url)).toBe(url);
  });

  it('devuelve null para valores que no podemos servir', () => {
    expect(publicImageUrl('events', 1, null)).toBeNull();
    expect(publicImageUrl('events', 1, '')).toBeNull();
    expect(publicImageUrl('events', 1, undefined)).toBeNull();
    expect(publicImageUrl('events', 1, 123)).toBeNull();
    // Ruta local del device: no la servimos, pero tampoco la rompemos.
    expect(publicImageUrl('events', 1, 'file:///data/img.jpg')).toBeNull();
  });

  it('devuelve null si no hay base URL configurada', () => {
    const prev = process.env.API_BASE_URL;
    delete process.env.API_BASE_URL;
    try {
      expect(publicImageUrl('events', 1, JPEG_DATA_URI)).toBeNull();
    } finally {
      process.env.API_BASE_URL = prev;
    }
  });
});

describe('isDataUriImage / isPublicImageUrl', () => {
  it('reconoce data-URIs de imagen', () => {
    expect(isDataUriImage(JPEG_DATA_URI)).toBe(true);
    expect(isDataUriImage(PNG_DATA_URI)).toBe(true);
  });

  it('rechaza otros data-URIs y basura', () => {
    expect(isDataUriImage('data:text/plain;base64,aGk=')).toBe(false);
    expect(isDataUriImage('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isDataUriImage('https://x.com/a.jpg')).toBe(false);
    expect(isDataUriImage(null)).toBe(false);
  });

  it('reconoce sólo http(s)', () => {
    expect(isPublicImageUrl('https://x.com/a.jpg')).toBe(true);
    expect(isPublicImageUrl('http://x.com/a.jpg')).toBe(true);
    expect(isPublicImageUrl('file:///x.jpg')).toBe(false);
    expect(isPublicImageUrl('data:image/jpeg;base64,AAAA')).toBe(false);
  });
});

describe('decodeDataUriImage', () => {
  it('decodifica un JPEG válido', () => {
    const out = decodeDataUriImage(JPEG_DATA_URI);
    expect(out).not.toBeNull();
    expect(out!.mime).toBe('image/jpeg');
    expect(out!.buffer.length).toBeGreaterThan(0);
  });

  it('decodifica un PNG válido', () => {
    const out = decodeDataUriImage(PNG_DATA_URI);
    expect(out!.mime).toBe('image/png');
  });

  it('acepta un data-URI con saltos de línea en el base64', () => {
    // Caso real: algunos generadores parten el base64 cada N caracteres.
    const comma = JPEG_DATA_URI.indexOf(',') + 1;
    const head = JPEG_DATA_URI.slice(0, comma);
    const body = JPEG_DATA_URI.slice(comma).replace(/(.{20})/g, '$1\n');
    expect(decodeDataUriImage(`${head}${body}`)).not.toBeNull();
  });

  it('rechaza HTML disfrazado de imagen (magic number no coincide)', () => {
    const evil = `data:image/jpeg;base64,${Buffer.from('<html><script>x</script></html>').toString('base64')}`;
    expect(decodeDataUriImage(evil)).toBeNull();
  });

  it('rechaza tipos que no permitimos', () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    expect(decodeDataUriImage(svg)).toBeNull();
  });

  it('rechaza imágenes más grandes que el máximo', () => {
    const huge = `data:image/jpeg;base64,${'A'.repeat(MAX_IMAGE_BYTES)}`;
    expect(decodeDataUriImage(huge)).toBeNull();
  });

  it('rechaza base64 malformado', () => {
    expect(decodeDataUriImage('data:image/jpeg;base64,!!!no-es-base64!!!')).toBeNull();
    expect(decodeDataUriImage('data:image/jpeg;base64,')).toBeNull();
  });

  it('rechaza valores que no son string', () => {
    expect(decodeDataUriImage({})).toBeNull();
    expect(decodeDataUriImage(42)).toBeNull();
    expect(decodeDataUriImage(null)).toBeNull();
  });
});

describe('storedImageBytes', () => {
  it('devuelve el binario cuando es data-URI', () => {
    expect(storedImageBytes(JPEG_DATA_URI)!.mime).toBe('image/jpeg');
  });

  it('devuelve null para URLs externas (hay que redirigir)', () => {
    expect(storedImageBytes('https://cdn.x.com/a.jpg')).toBeNull();
  });

  it('devuelve null para basura', () => {
    expect(storedImageBytes('no es imagen')).toBeNull();
    expect(storedImageBytes(null)).toBeNull();
  });
});
