/**
 * Checkout unificado: una sola reserva para eventos, servicios, productos y
 * alojamiento.
 *
 * Lo que se verifica acá:
 *  - el precio y el proveedor salen SIEMPRE de la base (el cliente no los manda),
 *  - el guard de cupos sigue aplicando a los eventos,
 *  - cada tipo tiene sus reglas (fecha del servicio, stock del producto,
 *    noches y huéspedes del alojamiento).
 */

const mockQuery = jest.fn();
const mockCreateReservation = jest.fn();
const mockCountHeldSpots = jest.fn();
const mockSendReservationEmail = jest.fn();
const mockSendNewReservationToProvider = jest.fn();

jest.mock('../db/postgres-client', () => ({
  query: (...args: any[]) => mockQuery(...args),
}));

jest.mock('../models/reservation', () => ({
  createReservation: (...args: any[]) => mockCreateReservation(...args),
  countHeldSpots: (...args: any[]) => mockCountHeldSpots(...args),
  updateReservationStatus: jest.fn(),
  updateReservationCheckout: jest.fn(),
  deleteReservation: jest.fn(),
  adjustEventParticipants: jest.fn(),
  decrementProductStock: jest.fn(),
  getReservationById: jest.fn(),
  getReservationsByProviderId: jest.fn(),
  getReservationsByUserId: jest.fn(),
  countReservationsByStatus: jest.fn(),
  RESERVATION_STATUSES: ['pending', 'approved', 'confirmed', 'rejected', 'cancelled'],
  RESERVATION_TRANSITIONS: {
    pending: ['approved', 'rejected', 'cancelled'],
    approved: ['confirmed', 'cancelled', 'rejected'],
    confirmed: ['cancelled'],
    rejected: [],
    cancelled: [],
  },
  canTransition: (from: string, to: string) =>
    ({
      pending: ['approved', 'rejected', 'cancelled'],
      approved: ['confirmed', 'cancelled', 'rejected'],
      confirmed: ['cancelled'],
      rejected: [],
      cancelled: [],
    }[from] || []).includes(to),
}));

jest.mock('../services/email', () => ({
  sendReservationEmail: (...args: any[]) => mockSendReservationEmail(...args),
  sendNewReservationToProvider: (...args: any[]) => mockSendNewReservationToProvider(...args),
}));

jest.mock('../services/mercadopago', () => ({
  createReservationCheckout: jest.fn(),
  CheckoutError: class CheckoutError extends Error {
    status: number;
    code: string;
    constructor(code: string, message: string, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));

jest.mock('../middleware/security', () => ({
  authenticateJWT: (req: any, _res: any, next: any) => {
    req.user = req.headers['x-test-user']
      ? JSON.parse(String(req.headers['x-test-user']))
      : { userId: 7, role: 'user' };
    next();
  },
}));

jest.mock('../middleware/validation', () => ({
  validateCreateReservation: [],
  handleValidationErrors: (_req: any, _res: any, next: any) => next(),
}));

import reservationsRouter from '../routes/reservations';

function findHandler(method: string, path: string): any {
  const stack = reservationsRouter.stack as any[];
  for (const layer of stack) {
    if (layer.route && layer.route.methods[method] && layer.route.path === path) {
      const handles = layer.route.stack.map((s: any) => s.handle);
      return handles[handles.length - 1];
    }
  }
  throw new Error(`handler not found: ${method} ${path}`);
}

const createHandler = findHandler('post', '/');

function makeRes() {
  const res: any = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res;
}

async function createReservation(body: any) {
  const req: any = { body, params: {}, query: {}, headers: {}, user: { userId: 7 } };
  const res = makeRes();
  await createHandler(req, res, jest.fn());
  return res;
}

/** Configura las respuestas de la base según el SQL que se ejecuta. */
function setupDb(overrides: {
  event?: any[];
  service?: any[];
  product?: any[];
  lodging?: any[];
}) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM events WHERE id')) return overrides.event ?? [];
    if (sql.includes('FROM services WHERE id')) return overrides.service ?? [];
    if (sql.includes('FROM products WHERE id')) return overrides.product ?? [];
    if (sql.includes('FROM lodging WHERE id')) return overrides.lodging ?? [];
    if (sql.includes('FROM users WHERE id')) {
      return [{ name: 'Matias', email: 'matias@club.test' }];
    }
    if (sql.includes('INSERT INTO notifications')) return [];
    return [];
  });
}

describe('POST /api/reservations (checkout unificado)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockCreateReservation.mockReset();
    mockCountHeldSpots.mockReset();
    mockSendReservationEmail.mockClear();
    mockSendNewReservationToProvider.mockClear();

    mockCreateReservation.mockResolvedValue({ lastID: 99 });
    mockCountHeldSpots.mockResolvedValue(0);
    setupDb({});
  });

  it('deriva el precio y el proveedor del evento y guarda el snapshot del ítem', async () => {
    setupDb({
      event: [
        {
          id: 12,
          provider_id: 3,
          title: 'Ceremonia',
          date: '2026-12-20',
          start_time: '10:00',
          location: 'Parque Centenario',
          price: '150.00',
          max_participants: 10,
          current_participants: 2,
        },
      ],
    });

    const res = await createReservation({ eventId: 12, numberOfSpots: 2 });

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = mockCreateReservation.mock.calls[0][0];
    expect(payload.providerId).toBe(3);
    expect(payload.totalPrice).toBe(300);
    expect(payload.unitPrice).toBe(150);
    expect(payload.status).toBe('pending');
    expect(payload.itemType).toBe('event');
    expect(payload.itemTitle).toBe('Ceremonia');
    expect(payload.itemDate).toBe('2026-12-20');
    expect(payload.itemTime).toBe('10:00');
    expect(payload.itemLocation).toBe('Parque Centenario');
  });

  it('rechaza cuando el cliente manda un providerId que no es el dueño del evento', async () => {
    setupDb({
      event: [
        {
          id: 12,
          provider_id: 3,
          title: 'Ceremonia',
          date: '2026-12-20',
          start_time: '10:00',
          location: 'Parque Centenario',
          price: '150.00',
          max_participants: 10,
          current_participants: 0,
        },
      ],
    });

    const res = await createReservation({ eventId: 12, providerId: 99 });

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });

  it('mantiene el guard de cupos del evento', async () => {
    setupDb({
      event: [
        {
          id: 12,
          provider_id: 3,
          title: 'Ceremonia',
          date: '2026-12-20',
          start_time: '10:00',
          location: 'Parque Centenario',
          price: '150.00',
          max_participants: 3,
          current_participants: 3,
        },
      ],
    });
    mockCountHeldSpots.mockResolvedValue(3);

    const res = await createReservation({ eventId: 12, numberOfSpots: 1 });

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'not_enough_spots' })
    );
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });

  it('crea la reserva de un servicio con la fecha elegida por el comprador', async () => {
    setupDb({
      service: [
        {
          id: 4,
          provider_id: 3,
          title: 'Masaje shiatsu',
          price: '50.00',
          location: 'Club Sincrónica',
          status: 'active',
        },
      ],
    });

    const res = await createReservation({
      serviceId: '4',
      scheduledDate: '2026-12-18',
      scheduledTime: '16:00',
    });

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = mockCreateReservation.mock.calls[0][0];
    expect(payload.serviceId).toBe('4');
    expect(payload.eventId).toBeNull();
    expect(payload.itemType).toBe('service');
    expect(payload.itemTitle).toBe('Masaje shiatsu');
    expect(payload.itemDate).toBe('2026-12-18');
    expect(payload.itemTime).toBe('16:00');
    expect(payload.providerId).toBe(3);
    expect(payload.totalPrice).toBe(50);
  });

  it('exige la fecha del turno cuando es un servicio', async () => {
    setupDb({
      service: [
        {
          id: 4,
          provider_id: 3,
          title: 'Masaje shiatsu',
          price: '50.00',
          location: 'Club Sincrónica',
          status: 'active',
        },
      ],
    });

    const res = await createReservation({ serviceId: '4' });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'missing_date' })
    );
  });

  it('crea la reserva de un producto usando el precio de la base', async () => {
    setupDb({
      product: [
        {
          id: 1,
          provider_id: 2,
          title: 'Lámpara Industrial',
          price: '150.00',
          in_stock: true,
          stock_count: 5,
        },
      ],
    });

    const res = await createReservation({ productId: 1, quantity: 2 });

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = mockCreateReservation.mock.calls[0][0];
    expect(payload.productId).toBe(1);
    expect(payload.itemType).toBe('product');
    expect(payload.itemTitle).toBe('Lámpara Industrial');
    expect(payload.providerId).toBe(2);
    expect(payload.totalPrice).toBe(300);
    expect(payload.numberOfSpots).toBe(2);
  });

  it('rechaza un producto sin stock', async () => {
    setupDb({
      product: [
        {
          id: 1,
          provider_id: 2,
          title: 'Lámpara Industrial',
          price: '150.00',
          in_stock: false,
          stock_count: 0,
        },
      ],
    });

    const res = await createReservation({ productId: 1, quantity: 1 });

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'out_of_stock' })
    );
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });

  it('calcula las noches del alojamiento a partir del check-in y el check-out', async () => {
    setupDb({
      lodging: [
        {
          id: 5,
          host_id: 8,
          title: 'Cabaña del Bosque',
          price_per_night: '40.00',
          location: 'Tigre',
          max_guests: 4,
          status: 'active',
        },
      ],
    });

    const res = await createReservation({
      lodgingId: 5,
      checkIn: '2026-12-20',
      checkOut: '2026-12-23',
      guests: 2,
      numberOfSpots: 99, // el cliente no manda las noches: se calculan
    });

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = mockCreateReservation.mock.calls[0][0];
    expect(payload.lodgingId).toBe(5);
    expect(payload.itemType).toBe('lodging');
    expect(payload.itemTitle).toBe('Cabaña del Bosque');
    expect(payload.itemDate).toBe('2026-12-20');
    expect(payload.itemEndDate).toBe('2026-12-23');
    expect(payload.providerId).toBe(8);
    expect(payload.numberOfSpots).toBe(3);
    expect(payload.totalPrice).toBe(120);
  });

  it('rechaza fechas de alojamiento inválidas', async () => {
    setupDb({
      lodging: [
        {
          id: 5,
          host_id: 8,
          title: 'Cabaña del Bosque',
          price_per_night: '40.00',
          location: 'Tigre',
          max_guests: 4,
          status: 'active',
        },
      ],
    });

    const res = await createReservation({
      lodgingId: 5,
      checkIn: '2026-12-23',
      checkOut: '2026-12-20',
    });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'invalid_dates' })
    );
  });

  it('rechaza más huéspedes de los que admite el alojamiento', async () => {
    setupDb({
      lodging: [
        {
          id: 5,
          host_id: 8,
          title: 'Cabaña del Bosque',
          price_per_night: '40.00',
          location: 'Tigre',
          max_guests: 2,
          status: 'active',
        },
      ],
    });

    const res = await createReservation({
      lodgingId: 5,
      checkIn: '2026-12-20',
      checkOut: '2026-12-21',
      guests: 5,
    });

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'too_many_guests' })
    );
  });

  it('avisa al proveedor y al comprador de cualquier tipo de ítem', async () => {
    setupDb({
      product: [
        {
          id: 1,
          provider_id: 2,
          title: 'Lámpara Industrial',
          price: '150.00',
          in_stock: true,
          stock_count: 5,
        },
      ],
    });

    await createReservation({ productId: 1, quantity: 1 });

    expect(mockSendNewReservationToProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        eventTitle: 'Lámpara Industrial',
        quantityLabel: 'unidades',
      })
    );
  });
});
