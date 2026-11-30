/**
 * Tests del flujo de reservas: pending → aprobación → pago → confirmación.
 *
 * Cubre la máquina de estados, el guard de cupos (double-booking de eventos)
 * y el IDOR de las transiciones.
 */

const mockQuery = jest.fn();
const mockCreateReservation = jest.fn();
const mockUpdateReservationStatus = jest.fn();
const mockUpdateReservationCheckout = jest.fn();
const mockDeleteReservation = jest.fn();
const mockAdjustEventParticipants = jest.fn();
const mockCountHeldSpots = jest.fn();
const mockGetReservationById = jest.fn();
const mockGetReservationsByProviderId = jest.fn();
const mockCountReservationsByStatus = jest.fn();
const mockSendReservationEmail = jest.fn();
const mockSendNewReservationToProvider = jest.fn();
const mockCreateCheckout = jest.fn();

jest.mock('../db/postgres-client', () => ({
  query: mockQuery,
}));

jest.mock('../models/reservation', () => ({
  createReservation: mockCreateReservation,
  updateReservationStatus: mockUpdateReservationStatus,
  updateReservationCheckout: mockUpdateReservationCheckout,
  deleteReservation: mockDeleteReservation,
  adjustEventParticipants: mockAdjustEventParticipants,
  countHeldSpots: mockCountHeldSpots,
  getReservationById: mockGetReservationById,
  getReservationsByProviderId: mockGetReservationsByProviderId,
  getReservationsByUserId: jest.fn(),
  countReservationsByStatus: mockCountReservationsByStatus,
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
  sendReservationEmail: mockSendReservationEmail,
  sendNewReservationToProvider: mockSendNewReservationToProvider,
}));

jest.mock('../services/mercadopago', () => ({
  createReservationCheckout: mockCreateCheckout,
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
      : { userId: 2, role: 'user' };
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
const statusHandler = findHandler('put', '/:id/status');
const confirmHandler = findHandler('post', '/:id/confirm');
const checkoutHandler = findHandler('post', '/:id/checkout/mercadopago');
const providerHandler = findHandler('get', '/provider/:userId');
const deleteHandler = findHandler('delete', '/:id');

function makeRes(overrides: any = {}) {
  const res: any = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    send: jest.fn().mockReturnThis(),
  };
  return Object.assign(res, overrides);
}

const EVENT_ROW = {
  id: 11,
  provider_id: 2,
  title: 'Cumple',
  date: '2026-12-06',
  start_time: '21:00',
  location: 'CS House',
  price: 200,
  max_participants: 10,
  current_participants: 0,
};

beforeEach(() => {
  mockQuery.mockReset();
  mockCreateReservation.mockReset();
  mockUpdateReservationStatus.mockReset();
  mockUpdateReservationCheckout.mockReset();
  mockDeleteReservation.mockReset();
  mockAdjustEventParticipants.mockReset();
  mockCountHeldSpots.mockReset();
  mockGetReservationById.mockReset();
  mockGetReservationsByProviderId.mockReset();
  mockCountReservationsByStatus.mockReset();
  mockSendReservationEmail.mockReset();
  mockSendNewReservationToProvider.mockReset();
  mockCreateCheckout.mockReset();

  mockCreateReservation.mockResolvedValue({ lastID: 99 });
  mockCountHeldSpots.mockResolvedValue(0);
  mockSendReservationEmail.mockResolvedValue(true);
  mockSendNewReservationToProvider.mockResolvedValue(true);
  mockCreateCheckout.mockResolvedValue({
    initPoint: 'https://mp.com/checkout/1',
    sandboxInitPoint: 'https://sandbox.mp.com/checkout/1',
    preferenceId: 'pref-1',
    appFeeAmount: 6,
    providerAmount: 194,
  });
});

describe('POST /api/reservations', () => {
  it('crea la reserva en estado pending y deriva el precio del evento', async () => {
    // query: eventos → usuario proveedor → usuario comprador
    mockQuery.mockResolvedValueOnce([EVENT_ROW]);
    mockQuery.mockResolvedValueOnce([{ name: 'Matias', email: 'matias@example.com' }]);
    mockQuery.mockResolvedValueOnce([{ name: 'Ana', email: 'ana@example.com' }]);

    const res = makeRes();
    await createHandler(
      {
        body: { eventId: 11, providerId: 2, numberOfSpots: 2, paymentMethod: 'web' },
        user: { userId: 28 },
      },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockCreateReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: 11,
        providerId: 2,
        numberOfSpots: 2,
        totalPrice: 400, // 200 x 2
        status: 'pending',
        paymentStatus: 'pending',
        userId: 28,
      })
    );
  });

  it('rechaza con 403 si el providerId no es el dueño del evento', async () => {
    mockQuery.mockResolvedValueOnce([EVENT_ROW]);

    const res = makeRes();
    await createHandler(
      {
        body: { eventId: 11, providerId: 999, numberOfSpots: 1 },
        user: { userId: 28 },
      },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });

  it('rechaza con 409 si no quedan cupos (guard de double-booking)', async () => {
    mockQuery.mockResolvedValueOnce([EVENT_ROW]);
    mockCountHeldSpots.mockResolvedValue(10); // evento lleno

    const res = makeRes();
    await createHandler(
      { body: { eventId: 11, providerId: 2, numberOfSpots: 1 }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'not_enough_spots' })
    );
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });

  it('devuelve 404 si el evento ya no existe', async () => {
    mockQuery.mockResolvedValueOnce([]);

    const res = makeRes();
    await createHandler(
      { body: { eventId: 999, providerId: 2, numberOfSpots: 1 }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockCreateReservation).not.toHaveBeenCalled();
  });
});

describe('PUT /api/reservations/:id/status', () => {
  const reservation = (overrides: any = {}) => ({
    id: 50,
    user_id: 28,
    provider_id: 2,
    status: 'pending',
    event_id: 11,
    event_title: 'Cumple',
    event_date: '2026-12-06',
    event_start_time: '21:00',
    event_location: 'CS House',
    event_price: 200,
    total_price: '200.00',
    number_of_spots: 1,
    user_name: 'Ana',
    user_email: 'ana@example.com',
    provider_name: 'Matias',
    provider_email: 'matias@example.com',
    ...overrides,
  });

  it('el proveedor aprueba una reserva con precio → approved + checkout + email al guest', async () => {
    mockGetReservationById.mockResolvedValue(reservation());

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'approved' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(50, 'approved', 'pending');
    expect(mockCreateCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: 50, amount: 200, providerId: 2 })
    );
    expect(mockUpdateReservationCheckout).toHaveBeenCalledWith(
      50,
      'https://mp.com/checkout/1'
    );
    expect(mockSendReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'approved',
        checkoutUrl: 'https://mp.com/checkout/1',
      })
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'approved', checkout_url: 'https://mp.com/checkout/1' })
    );
  });

  it('si el proveedor no conectó MercadoPago, aprueba igual y avisa con warning', async () => {
    mockGetReservationById.mockResolvedValue(reservation());
    mockCreateCheckout.mockRejectedValue(
      new (require('../services/mercadopago').CheckoutError)(
        'vendor_not_connected',
        'El organizador todavía no vinculó su cuenta de MercadoPago.',
        402
      )
    );

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'approved' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(50, 'approved', 'pending');
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'approved',
        checkout_url: null,
        warning: expect.stringContaining('MercadoPago'),
      })
    );
    // Sin link no hay email de pago.
    expect(mockSendReservationEmail).not.toHaveBeenCalled();
  });

  it('el proveedor aprueba un evento gratis → confirmed + cupo + email', async () => {
    mockGetReservationById.mockResolvedValue(
      reservation({ event_price: 0, total_price: '0.00' })
    );

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'approved' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(50, 'confirmed', 'free');
    expect(mockAdjustEventParticipants).toHaveBeenCalledWith(11, 1);
    expect(mockSendReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmed' })
    );
  });

  it('un usuario que no es el proveedor no puede aprobar', async () => {
    mockGetReservationById.mockResolvedValue(reservation());

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'approved' }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
  });

  it('un cliente sí puede cancelar su propia reserva', async () => {
    mockGetReservationById.mockResolvedValue(reservation());

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'cancelled' }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(res.status).not.toHaveBeenCalledWith(403);
    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(50, 'cancelled', 'cancelled');
  });

  it('cancelar una reserva confirmada libera el cupo', async () => {
    mockGetReservationById.mockResolvedValue(reservation({ status: 'confirmed' }));

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'cancelled' }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(mockAdjustEventParticipants).toHaveBeenCalledWith(11, -1);
  });

  it('rechaza una transición inválida (confirmed → approved) con 409', async () => {
    mockGetReservationById.mockResolvedValue(reservation({ status: 'confirmed' }));

    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'approved' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
  });

  it('rechaza un estado desconocido con 400', async () => {
    const res = makeRes();
    await statusHandler(
      { params: { id: '50' }, body: { status: 'inventado' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe('POST /api/reservations/:id/checkout/mercadopago', () => {
  it('genera la preferencia de MercadoPago para una reserva aprobada', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'approved',
      event_id: 11,
      event_title: 'Cumple',
      total_price: '200.00',
      number_of_spots: 1,
      user_name: 'Ana',
      user_email: 'ana@example.com',
    });
    mockCreateCheckout.mockResolvedValue({
      initPoint: 'https://mp.com/checkout/1',
      sandboxInitPoint: 'https://sandbox.mp.com/checkout/1',
      preferenceId: 'pref-1',
      appFeeAmount: 6,
      providerAmount: 194,
    });

    const res = makeRes();
    await checkoutHandler(
      { params: { id: '50' }, body: {}, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(mockCreateCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: 50, amount: 200, providerId: 2 })
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ init_point: 'https://mp.com/checkout/1', app_fee: 6 })
    );
  });

  it('no genera checkout para una reserva ya cancelada', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'cancelled',
      total_price: '200.00',
    });

    const res = makeRes();
    await checkoutHandler(
      { params: { id: '50' }, body: {}, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockCreateCheckout).not.toHaveBeenCalled();
  });

  it('reutiliza el checkout existente en vez de crear otra preferencia', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'approved',
      event_id: 11,
      event_title: 'Cumple',
      total_price: '200.00',
      number_of_spots: 1,
      checkout_url: 'https://mp.com/checkout/existente',
    });

    const res = makeRes();
    await checkoutHandler(
      { params: { id: '50' }, body: {}, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(mockCreateCheckout).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        init_point: 'https://mp.com/checkout/existente',
        reused: true,
      })
    );
  });

  it('reenvía el link de pago por email cuando la preferencia ya existe', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'approved',
      event_id: 11,
      event_title: 'Cumple',
      total_price: '200.00',
      number_of_spots: 1,
      checkout_url: 'https://mp.com/checkout/existente',
    });
    mockSendReservationEmail.mockResolvedValue(true);

    const res = makeRes();
    await checkoutHandler(
      { params: { id: '50' }, body: {}, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(mockCreateCheckout).not.toHaveBeenCalled();
    expect(mockSendReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'approved',
        checkoutUrl: 'https://mp.com/checkout/existente',
      })
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ reused: true, emailed: true })
    );
  });
});

describe('POST /api/reservations/:id/confirm', () => {
  it('confirma una reserva pagada, suma el cupo y manda el email', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'approved',
      event_id: 11,
      event_title: 'Cumple',
      total_price: '200.00',
      number_of_spots: 2,
      user_name: 'Ana',
      user_email: 'ana@example.com',
    });

    const res = makeRes();
    await confirmHandler(
      { params: { id: '50' }, body: {}, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(50, 'confirmed', 'paid');
    expect(mockAdjustEventParticipants).toHaveBeenCalledWith(11, 2);
    expect(mockSendReservationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmed', totalPrice: 200 })
    );
  });

  it('es idempotente: no vuelve a sumar cupos si ya estaba confirmada', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'confirmed',
      event_id: 11,
      total_price: '200.00',
      number_of_spots: 1,
    });

    const res = makeRes();
    await confirmHandler(
      { params: { id: '50' }, body: {}, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(mockAdjustEventParticipants).not.toHaveBeenCalled();
    expect(mockSendReservationEmail).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/reservations/:id', () => {  it('el cliente puede borrar su propia solicitud pendiente', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'pending',
      total_price: '200.00',
    });

    const res = makeRes();
    await deleteHandler(
      { params: { id: '50' }, user: { userId: 28 } },
      res,
      jest.fn()
    );

    expect(mockDeleteReservation).toHaveBeenCalledWith(50);
    expect(res.status).not.toHaveBeenCalledWith(403);
  });

  it('un tercero no puede borrar la reserva', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'pending',
      total_price: '200.00',
    });

    const res = makeRes();
    await deleteHandler(
      { params: { id: '50' }, user: { userId: 99 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockDeleteReservation).not.toHaveBeenCalled();
  });

  it('no deja borrar una reserva confirmada (hay que cancelarla)', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 50,
      user_id: 28,
      provider_id: 2,
      status: 'confirmed',
      total_price: '200.00',
    });

    const res = makeRes();
    await deleteHandler(
      { params: { id: '50' }, user: { userId: 2 } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockDeleteReservation).not.toHaveBeenCalled();
  });
});

describe('GET /api/reservations/provider/:userId', () => {  it('devuelve las reservas reales y el resumen por estado', async () => {
    mockGetReservationsByProviderId.mockResolvedValue([
      { id: 9, user_name: 'Marta de la Llosa', event_title: 'Cumple', status: 'pending' },
    ]);
    mockCountReservationsByStatus.mockResolvedValue({
      pending: 1,
      approved: 0,
      confirmed: 2,
      rejected: 0,
      cancelled: 0,
    });

    const res = makeRes();
    await providerHandler({ params: { userId: '2' }, user: { userId: 2 } }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: expect.objectContaining({ pending: 1, confirmed: 2 }),
      })
    );
  });

  it('impide que un usuario vea las reservas de otro proveedor', async () => {
    const res = makeRes();
    await providerHandler({ params: { userId: '3' }, user: { userId: 2 } }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockGetReservationsByProviderId).not.toHaveBeenCalled();
  });
});
