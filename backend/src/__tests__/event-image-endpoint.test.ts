/**
 * GET /api/events/:id/image — sirve la foto guardada en la columna `image`.
 *
 * La lista (`GET /api/events`) reescribe los data-URIs a esta URL para que
 * no devuelva binarios; acá se comprueba que el endpoint los sirve bien.
 */
const mockGetImage = jest.fn();
const mockGetEvents = jest.fn();

jest.mock('../models/database-sqljs', () => ({
  eventQueries: {
    getImage: (...a: any[]) => mockGetImage(...a),
    getEvents: (...a: any[]) => mockGetEvents(...a),
    getEventsByProvider: jest.fn().mockResolvedValue([]),
    getEventById: jest.fn().mockResolvedValue(null),
    createEvent: jest.fn(),
    updateEvent: jest.fn(),
    deleteEvent: jest.fn(),
  },
}));

jest.mock('../middleware/security', () => ({
  authenticateJWT: (_req: any, _res: any, next: any) => next(),
}));

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
const JPEG_DATA_URI = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`;

// La caché en memoria del endpoint vive entre tests: hay que vaciarla en
// cada beforeEach para que un HIT de un test anterior no contamine el siguiente.
const { invalidateImageCache } = require('../services/image-cache');

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.redirect = jest.fn().mockReturnValue(res);
  res.headers = {};
  res.set = jest.fn((key: string, value: string) => {
    res.headers[key] = value;
    return res;
  });
  return res;
}

async function callImageRoute(params: Record<string, string>) {
  const mod = require('../routes/events');
  const router = mod.default || mod.router;
  const routeLayer = router.stack.find((l: any) => l.route?.path === '/:id/image');
  if (!routeLayer) throw new Error('route /:id/image not found');
  const layers = routeLayer.route.stack;
  const handler = layers[layers.length - 1].handle;

  const req: any = { params, headers: {}, get: () => undefined };
  const res = makeRes();
  await handler(req, res, jest.fn());
  return res;
}

beforeEach(() => {
  mockGetImage.mockReset();
  mockGetEvents.mockReset();
  invalidateImageCache();
  process.env.API_BASE_URL = 'https://clubsincronica-backend.onrender.com';
});

describe('GET /api/events/:id/image', () => {
  it('sirve el binario con el Content-Type correcto', async () => {
    mockGetImage.mockResolvedValue(JPEG_DATA_URI);

    const res = await callImageRoute({ id: '42' });

    expect(res.headers['Content-Type']).toBe('image/jpeg');
    expect(res.headers['Cache-Control']).toBe('public, max-age=86400');
    expect(res.send).toHaveBeenCalledWith(JPEG_BYTES);
    expect(res.status).not.toHaveBeenCalledWith(404);
  });

  it('responde 404 si el evento no tiene imagen', async () => {
    mockGetImage.mockResolvedValue(null);

    const res = await callImageRoute({ id: '42' });

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).not.toHaveBeenCalled();
  });

  it('responde 404 si la imagen guardada no es válida', async () => {
    mockGetImage.mockResolvedValue('basura que no es imagen');

    const res = await callImageRoute({ id: '42' });

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).not.toHaveBeenCalled();
  });

  it('redirige cuando la imagen está alojada en otro lado', async () => {
    mockGetImage.mockResolvedValue('https://cdn.example.com/foto.jpg');

    const res = await callImageRoute({ id: '42' });

    expect(res.redirect).toHaveBeenCalledWith(302, 'https://cdn.example.com/foto.jpg');
    expect(res.send).not.toHaveBeenCalled();
  });

  it('rechaza ids inválidos sin consultar la base', async () => {
    const res = await callImageRoute({ id: 'abc' });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockGetImage).not.toHaveBeenCalled();
  });

  it('rechaza ids no numéricos negativos', async () => {
    const res = await callImageRoute({ id: '-5' });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockGetImage).not.toHaveBeenCalled();
  });
});

describe('caché en memoria del endpoint (DNR 87)', () => {
  it('la segunda petición sirve HIT sin volver a tocar la base', async () => {
    mockGetImage.mockResolvedValue(JPEG_DATA_URI);

    const first = await callImageRoute({ id: '77' });
    const second = await callImageRoute({ id: '77' });

    expect(first.headers['X-Image-Cache']).toBe('MISS');
    expect(second.headers['X-Image-Cache']).toBe('HIT');
    expect(mockGetImage).toHaveBeenCalledTimes(1);
    expect(first.send).toHaveBeenCalledWith(JPEG_BYTES);
    expect(second.send).toHaveBeenCalledWith(JPEG_BYTES);
    expect(second.headers['Content-Type']).toBe('image/jpeg');
    expect(second.headers['Cache-Control']).toBe('public, max-age=86400');
  });

  it('ids distintos tienen entradas distintas', async () => {
    mockGetImage.mockResolvedValue(JPEG_DATA_URI);

    await callImageRoute({ id: '1' });
    await callImageRoute({ id: '2' });

    expect(mockGetImage).toHaveBeenCalledTimes(2);
  });

  it('no cachea 404 (una imagen recién agregada se ve al toque)', async () => {
    mockGetImage.mockResolvedValue(null);
    const missing = await callImageRoute({ id: '9' });
    expect(missing.status).toHaveBeenCalledWith(404);

    mockGetImage.mockResolvedValue(JPEG_DATA_URI);
    const now = await callImageRoute({ id: '9' });
    expect(now.headers['X-Image-Cache']).toBe('MISS');
    expect(mockGetImage).toHaveBeenCalledTimes(2);
  });

  it('al editar el evento (PUT /:id) la caché se invalida', async () => {
    mockGetImage.mockResolvedValue(JPEG_DATA_URI);
    await callImageRoute({ id: '42' });
    expect(mockGetImage).toHaveBeenCalledTimes(1);

    // PUT /:id — el handler limpia la caché tras updateEvent.
    mockGetEvents.mockResolvedValue([{ id: 42, provider_id: 1, location: 'Lotus' }]);
    const mod = require('../routes/events');
    const router = mod.default || mod.router;
    const putLayer = router.stack.find(
      (l: any) => l.route?.path === '/:id' && l.route.methods.put
    );
    if (!putLayer) throw new Error('route PUT /:id not found');
    const layers = putLayer.route.stack;
    const handler = layers[layers.length - 1].handle;
    const req: any = {
      params: { id: '42' },
      body: { title: 'Travesia editada' },
      headers: {},
      get: () => undefined,
      user: { userId: 1, role: 'superuser' },
    };
    const res = makeRes();
    await handler(req, res, jest.fn());
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Event updated successfully' })
    );

    const after = await callImageRoute({ id: '42' });
    expect(after.headers['X-Image-Cache']).toBe('MISS');
    expect(mockGetImage).toHaveBeenCalledTimes(2);
  });
});
