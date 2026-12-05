/**
 * Cliente de Cloudinary (CDN de imágenes de la app).
 *
 * Lo que se verifica acá:
 *   · la configuración se lee de variables de entorno (nunca del repo);
 *   · una imagen embebida (data-URI) se sube al CDN y se devuelve una URL;
 *   · si Cloudinary NO está configurado o falla, la foto NO se pierde: se
 *     conserva el valor original (DNR 87/DNR 92: la foto en la base es lo que
 *     quema la cuota de network transfer de Neon).
 */
import {
  cloudinaryConfig,
  deliveryUrl,
  externalizeImage,
  externalizeImageList,
  isCloudinaryConfigured,
  uploadDataUriImage,
} from '../services/cloudinary';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
const JPEG_DATA_URI = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`;

const originalFetch = global.fetch;

function mockFetch(impl: (url: string, init: any) => Promise<any>) {
  const fn = jest.fn(impl);
  (global as any).fetch = fn;
  return fn;
}

function okResponse(payload: any) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  } as any;
}

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = 'testcloud';
  process.env.CLOUDINARY_API_KEY = 'key123';
  process.env.CLOUDINARY_API_SECRET = 'secret123';
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  global.fetch = originalFetch;
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
  jest.restoreAllMocks();
});

describe('configuración por variables de entorno', () => {
  it('no está configurado si falta alguna variable', () => {
    delete process.env.CLOUDINARY_API_SECRET;
    expect(cloudinaryConfig()).toBeNull();
    expect(isCloudinaryConfigured()).toBe(false);
  });

  it('lee cloud, key y secret del entorno', () => {
    expect(cloudinaryConfig()).toEqual({
      cloudName: 'testcloud',
      apiKey: 'key123',
      apiSecret: 'secret123',
    });
    expect(isCloudinaryConfigured()).toBe(true);
  });
});

describe('deliveryUrl', () => {
  it('inyecta las transformaciones de entrega', () => {
    const secure = 'https://res.cloudinary.com/testcloud/image/upload/v123/abc.jpg';
    expect(deliveryUrl(secure, 'event')).toBe(
      'https://res.cloudinary.com/testcloud/image/upload/c_limit,w_1600,f_auto,q_auto/v123/abc.jpg'
    );
    expect(deliveryUrl(secure, 'avatar')).toContain('c_limit,w_400,h_400');
  });

  it('no rompe una URL que no es de Cloudinary', () => {
    expect(deliveryUrl('https://cdn.example.com/x.jpg')).toBe('https://cdn.example.com/x.jpg');
  });
});

describe('uploadDataUriImage', () => {
  it('sube la imagen y devuelve la URL de entrega', async () => {
    const fetchMock = mockFetch(async () =>
      okResponse({
        secure_url: 'https://res.cloudinary.com/testcloud/image/upload/v123/abc.jpg',
      })
    );

    const url = await uploadDataUriImage(JPEG_DATA_URI, {
      kind: 'event',
      folder: 'club/events',
    });

    expect(url).toBe(
      'https://res.cloudinary.com/testcloud/image/upload/c_limit,w_1600,f_auto,q_auto/v123/abc.jpg'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [calledUrl, init] = (fetchMock as any).mock.calls[0];
    expect(calledUrl).toContain('/v1_1/testcloud/image/upload');
    expect(init.method).toBe('POST');
    // Firma con Basic auth (NO hand-rolling el HMAC: DNR 81).
    expect(init.headers.Authorization).toBe(
      `Basic ${Buffer.from('key123:secret123').toString('base64')}`
    );
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('lanza un error claro si la API responde con error', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":{"message":"Invalid Signature"}}',
    }) as any);

    await expect(uploadDataUriImage(JPEG_DATA_URI)).rejects.toThrow(/401/);
  });
});

describe('externalizeImage', () => {
  it('convierte un data-URI en la URL del CDN', async () => {
    mockFetch(async () =>
      okResponse({
        secure_url: 'https://res.cloudinary.com/testcloud/image/upload/v9/xyz.jpg',
      })
    );

    const result = await externalizeImage(JPEG_DATA_URI, { kind: 'event' });
    expect(result).toContain('https://res.cloudinary.com/testcloud/image/upload/');
  });

  it('sin CDN configurado conserva el data-URI (no se rompe nada)', async () => {
    delete process.env.CLOUDINARY_API_KEY;
    const fetchMock = mockFetch(async () => okResponse({}));

    const result = await externalizeImage(JPEG_DATA_URI);

    expect(result).toBe(JPEG_DATA_URI);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('si la subida falla conserva el valor original (la foto no se pierde)', async () => {
    mockFetch(async () => ({
      ok: false,
      status: 500,
      text: async () => 'boom',
    }) as any);

    const result = await externalizeImage(JPEG_DATA_URI);

    expect(result).toBe(JPEG_DATA_URI);
  });

  it('una URL http(s) pasa sin tocar Cloudinary', async () => {
    const fetchMock = mockFetch(async () => okResponse({}));

    const result = await externalizeImage('https://cdn.example.com/foto.jpg');

    expect(result).toBe('https://cdn.example.com/foto.jpg');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('null/undefined se devuelven tal cual', async () => {
    expect(await externalizeImage(null)).toBeNull();
    expect(await externalizeImage(undefined)).toBeUndefined();
  });
});

describe('externalizeImageList', () => {
  it('mapea cada imagen de la lista', async () => {
    mockFetch(async () =>
      okResponse({
        secure_url: 'https://res.cloudinary.com/testcloud/image/upload/v1/a.jpg',
      })
    );

    const result = await externalizeImageList([JPEG_DATA_URI, 'https://cdn.example.com/b.jpg'], {
      kind: 'product',
    });

    expect(result).toHaveLength(2);
    expect(String(result[0])).toContain('res.cloudinary.com');
    expect(result[1]).toBe('https://cdn.example.com/b.jpg');
  });
});
