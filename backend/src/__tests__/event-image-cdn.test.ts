/**
 * Las fotos de los eventos van al CDN de Cloudinary (DNR 87/DNR 92).
 *
 * Lo que se verifica acá:
 *   · al crear o editar un evento con una foto embebida (data-URI), lo que se
 *     guarda en la base es la URL del CDN, NO el data-URI ⇒ las fotos no
 *     consumen el network transfer de Neon;
 *   · si el body no trae foto, no se toca nada.
 */
const mockCreateEvent = jest.fn();
const mockUpdateEvent = jest.fn();
const mockGetEvents = jest.fn();
const mockGetImage = jest.fn();
const mockExternalizeImage = jest.fn();

jest.mock('../models/database-sqljs', () => ({
  eventQueries: {
    createEvent: (...a: any[]) => mockCreateEvent(...a),
    updateEvent: (...a: any[]) => mockUpdateEvent(...a),
    getEvents: (...a: any[]) => mockGetEvents(...a),
    getEventsByProvider: jest.fn().mockResolvedValue([]),
    getEventById: jest.fn().mockResolvedValue(null),
    getImage: (...a: any[]) => mockGetImage(...a),
    deleteEvent: jest.fn(),
  },
}));

jest.mock('../middleware/security', () => ({
  authenticateJWT: (_req: any, _res: any, next: any) => next(),
}));

jest.mock('../services/cloudinary', () => ({
  externalizeImage: (...a: any[]) => mockExternalizeImage(...a),
}));

jest.mock('../services/geocode', () => ({
  geocodeAddress: jest.fn().mockResolvedValue(null),
}));

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
const JPEG_DATA_URI = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`;
const CDN_URL =
  'https://res.cloudinary.com/testcloud/image/upload/c_limit,w_1600,f_auto,q_auto/v1/abc.jpg';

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

async function callHandler(method: 'post' | 'put', path: string, req: any) {
  const mod = require('../routes/events');
  const router = mod.default || mod.router;
  const layer = router.stack.find(
    (l: any) => l.route?.path === path && !!l.route.methods[method]
  );
  if (!layer) throw new Error(`route ${method.toUpperCase()} ${path} not found`);
  const layers = layer.route.stack;
  const handler = layers[layers.length - 1].handle;
  const res = makeRes();
  await handler({ params: {}, headers: {}, get: () => undefined, ...req }, res, jest.fn());
  return res;
}

beforeEach(() => {
  mockCreateEvent.mockReset().mockResolvedValue({ lastID: 7 });
  mockUpdateEvent.mockReset().mockResolvedValue(undefined);
  mockGetEvents.mockReset().mockResolvedValue([]);
  mockGetImage.mockReset().mockResolvedValue(null);
  mockExternalizeImage.mockReset().mockImplementation(async (value: unknown) =>
    typeof value === 'string' && value.startsWith('data:') ? CDN_URL : value
  );
});

describe('POST /api/events con foto embebida', () => {
  it('guarda la URL del CDN, no el data-URI', async () => {
    const res = await callHandler('post', '/', {
      body: {
        title: 'Travesía Sonora',
        category: 'Encuentro',
        date: '2026-12-09',
        startTime: '09:00',
        endTime: '10:30',
        image: JPEG_DATA_URI,
      },
      user: { userId: 2, role: 'superuser' },
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockExternalizeImage).toHaveBeenCalledWith(JPEG_DATA_URI, {
      kind: 'event',
      folder: 'club/events',
    });
    expect(mockCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ image: CDN_URL, providerId: 2 })
    );
  });

  it('sin foto no toca Cloudinary', async () => {
    await callHandler('post', '/', {
      body: {
        title: 'Sin foto',
        category: 'Encuentro',
        date: '2026-12-09',
        startTime: '09:00',
        endTime: '10:30',
      },
      user: { userId: 2, role: 'superuser' },
    });

    expect(mockExternalizeImage).not.toHaveBeenCalled();
    expect(mockCreateEvent.mock.calls[0][0].image).toBeUndefined();
  });
});

describe('PUT /api/events/:id con foto embebida', () => {
  it('guarda la URL del CDN en la actualización', async () => {
    mockGetEvents.mockResolvedValue([{ id: 42, provider_id: 2, location: 'Lotus' }]);

    const res = await callHandler('put', '/:id', {
      params: { id: '42' },
      body: { title: 'Travesía editada', image: JPEG_DATA_URI },
      user: { userId: 2, role: 'superuser' },
    });

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Event updated successfully' })
    );
    expect(mockExternalizeImage).toHaveBeenCalledWith(JPEG_DATA_URI, {
      kind: 'event',
      folder: 'club/events',
    });
    expect(mockUpdateEvent).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ image: CDN_URL })
    );
  });

  it('sin foto en el body no toca Cloudinary', async () => {
    mockGetEvents.mockResolvedValue([{ id: 42, provider_id: 2, location: 'Lotus' }]);

    await callHandler('put', '/:id', {
      params: { id: '42' },
      body: { title: 'Travesía editada' },
      user: { userId: 2, role: 'superuser' },
    });

    expect(mockExternalizeImage).not.toHaveBeenCalled();
  });
});
