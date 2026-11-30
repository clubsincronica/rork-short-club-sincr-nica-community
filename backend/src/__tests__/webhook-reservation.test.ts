/**
 * El webhook de MercadoPago tiene que encontrar la reserva aunque la
 * transacción guarde el id de la PREFERENCIA y no el del PAGO (que es lo que
 * manda MercadoPago en la notificación).
 */

const mockQuery = jest.fn();
const mockGetReservationById = jest.fn();
const mockUpdateReservationStatus = jest.fn();
const mockAdjustEventParticipants = jest.fn();
const mockSendReservationEmail = jest.fn().mockResolvedValue(true);
const mockUpdateTransactionStatus = jest.fn();
const mockPaymentGet = jest.fn();

jest.mock('../db/postgres-client', () => ({ query: (...args: any[]) => mockQuery(...args) }));
jest.mock('../models/transaction', () => ({
  updateTransactionStatus: (...args: any[]) => mockUpdateTransactionStatus(...args),
}));
jest.mock('../models/reservation', () => ({
  getReservationById: (...args: any[]) => mockGetReservationById(...args),
  updateReservationStatus: (...args: any[]) => mockUpdateReservationStatus(...args),
  adjustEventParticipants: (...args: any[]) => mockAdjustEventParticipants(...args),
  canTransition: () => true,
}));
jest.mock('../services/email', () => ({
  sendReservationEmail: (...args: any[]) => mockSendReservationEmail(...args),
}));
jest.mock('mercadopago', () => ({
  MercadoPagoConfig: jest.fn().mockImplementation(() => ({})),
  Payment: jest.fn().mockImplementation(() => ({ get: (...args: any[]) => mockPaymentGet(...args) })),
}));

const SECRET = 'webhook-secret-de-prueba';

/** Arma los headers con la firma HMAC que MercadoPago manda. */
function firma(dataId: string) {
  const crypto = require('crypto');
  const requestId = 'req-1';
  const ts = '1700000000';
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', SECRET).update(manifest).digest('hex');
  return {
    'x-signature': `ts=${ts},v1=${v1}`,
    'x-request-id': requestId,
  };
}

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.send = jest.fn().mockReturnValue(res);
  res.sendStatus = jest.fn().mockReturnValue(res);
  return res;
}

async function callWebhook(
  body: any,
  headers: Record<string, string> = {},
  query: Record<string, any> = {}
) {
  const mod = require('../routes/webhooks');
  const router = mod.default || mod.router;
  const routeLayer = router.stack.find((l: any) => l.route?.path === '/mercadopago');
  const layers = routeLayer.route.stack;
  const handler = layers[layers.length - 1].handle;

  const req: any = { body, headers, query, get: () => undefined };
  const res = makeRes();
  await handler(req, res, jest.fn());
  return res;
}

describe('webhook de MercadoPago', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockGetReservationById.mockReset();
    mockUpdateReservationStatus.mockReset();
    mockAdjustEventParticipants.mockReset();
    mockUpdateTransactionStatus.mockReset();
    mockSendReservationEmail.mockClear();
    mockPaymentGet.mockReset();

    process.env.MERCADOPAGO_WEBHOOK_SECRET = SECRET;

    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('mp_access_token')) return [{ mp_access_token: 'token-del-proveedor' }];
      return [];
    });

    mockGetReservationById.mockResolvedValue({
      id: 77,
      user_id: 28,
      provider_id: 2,
      status: 'approved',
      number_of_spots: 1,
      total_price: '15000.00',
      event_id: 12,
      event_title: 'Ceremonia',
      event_date: '2026-12-20',
      user_name: 'Marta',
      user_email: 'marta@example.com',
    });
  });

  afterEach(() => {
    delete process.env.MERCADOPAGO_WEBHOOK_SECRET;
  });

  it('confirma la reserva leyendo el external_reference del pago', async () => {
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
      external_reference: 'reservation:77',
    });

    const res = await callWebhook(
      { type: 'payment', data: { id: '9001' } },
      firma('9001')
    );

    expect(res.sendStatus).toHaveBeenCalledWith(200);
    expect(mockGetReservationById).toHaveBeenCalledWith(77);
    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
    expect(mockAdjustEventParticipants).toHaveBeenCalledWith(12, 1);
    expect(mockSendReservationEmail).toHaveBeenCalledTimes(1);
  });

  it('es idempotente: si ya estaba confirmada no vuelve a sumar cupos', async () => {
    mockGetReservationById.mockResolvedValue({
      id: 77,
      user_id: 28,
      provider_id: 2,
      status: 'confirmed',
      number_of_spots: 1,
      total_price: '15000.00',
      event_id: 12,
      event_title: 'Ceremonia',
      user_name: 'Marta',
      user_email: 'marta@example.com',
    });
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
      external_reference: 'reservation:77',
    });

    await callWebhook(
      { type: 'payment', data: { id: '9001' } },
      firma('9001')
    );

    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
    expect(mockAdjustEventParticipants).not.toHaveBeenCalled();
    expect(mockSendReservationEmail).not.toHaveBeenCalled();
  });

  it('cae a la transacción cuando el pago no trae external_reference', async () => {
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('mp_access_token')) return [{ mp_access_token: 'token-del-proveedor' }];
      if (sql.includes('booking_id')) return [{ booking_id: 77 }];
      return [];
    });

    await callWebhook(
      { type: 'payment', data: { id: '9001' } },
      firma('9001')
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
  });

  it('rechaza el webhook sin firma válida', async () => {
    const res = await callWebhook(
      { type: 'payment', data: { id: '9001' } },
      { 'x-signature': 'ts=1,v1=deadbeef', 'x-request-id': 'req-1' }
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
  });

  it('usa los datos de la notificación si la API de MP no responde', async () => {
    // Ningún token puede leer el pago (pago de sandbox, por ejemplo).
    mockPaymentGet.mockRejectedValue(new Error('sin acceso'));

    await callWebhook(
      {
        type: 'payment',
        action: 'payment.updated',
        data: {
          id: '9001',
          status: 'approved',
          external_reference: 'reservation:77',
        },
      },
      firma('9001')
    );

    expect(mockGetReservationById).toHaveBeenCalledWith(77);
    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
    expect(mockAdjustEventParticipants).toHaveBeenCalledWith(12, 1);
    expect(mockSendReservationEmail).toHaveBeenCalledTimes(1);
  });

  it('no confirma nada si el pago no está aprobado', async () => {
    mockPaymentGet.mockRejectedValue(new Error('sin acceso'));

    await callWebhook(
      {
        type: 'payment',
        data: { id: '9001', status: 'rejected', external_reference: 'reservation:77' },
      },
      firma('9001')
    );

    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
    expect(mockSendReservationEmail).not.toHaveBeenCalled();
  });

  it('lee el id y el tipo del query string (así manda MercadoPago)', async () => {
    // MP notifica en /api/webhooks/mercadopago?data_id=9001&type=payment
    // y la firma se calcula sobre el data_id del query.
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
      external_reference: 'reservation:77',
    });

    const res = await callWebhook(
      { id: 12345, live_mode: true, type: 'payment', action: 'payment.updated', data: { id: '9001' } },
      firma('9001'),
      { data_id: '9001', type: 'payment' }
    );

    expect(res.sendStatus).toHaveBeenCalledWith(200);
    expect(mockGetReservationById).toHaveBeenCalledWith(77);
    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
  });

  it('funciona aunque el body venga vacío y sólo haya query', async () => {
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      external_reference: 'reservation:77',
    });

    await callWebhook({}, firma('9001'), { data_id: '9001', type: 'payment' });

    expect(mockGetReservationById).toHaveBeenCalledWith(77);
    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
  });

  it('acepta el formato IPN (sin firma) pero sólo si el pago es nuestro', async () => {
    // Aviso IPN: ?id=9001&topic=payment — no se puede validar con el secret.
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
      external_reference: 'reservation:77',
    });
    // Pero el pago NO está en nuestra tabla de transacciones.
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('mp_access_token')) return [{ mp_access_token: 'token-del-proveedor' }];
      if (sql.includes('booking_id')) return [];
      return [];
    });

    const res = await callWebhook(
      {},
      { 'x-signature': 'ts=1,v1=deadbeef', 'x-request-id': 'req-1' },
      { id: '9001', topic: 'payment' }
    );

    // No se rechaza (MP dejaría de reintentar) pero tampoco se confirma nada.
    expect(res.sendStatus).toHaveBeenCalledWith(200);
    expect(mockUpdateReservationStatus).not.toHaveBeenCalled();
  });

  it('el aviso IPN sí confirma un pago que está en nuestras transacciones', async () => {
    mockPaymentGet.mockResolvedValue({
      id: '9001',
      status: 'approved',
      preference_id: 'pref-1',
      external_reference: 'reservation:77',
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('mp_access_token')) return [{ mp_access_token: 'token-del-proveedor' }];
      if (sql.includes('booking_id')) return [{ booking_id: 77 }];
      return [];
    });

    await callWebhook(
      {},
      { 'x-signature': 'ts=1,v1=deadbeef', 'x-request-id': 'req-1' },
      { id: '9001', topic: 'payment' }
    );

    expect(mockUpdateReservationStatus).toHaveBeenCalledWith(77, 'confirmed', 'paid');
  });
});
