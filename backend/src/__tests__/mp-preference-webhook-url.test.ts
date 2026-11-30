/**
 * La preferencia de MercadoPago tiene que llevar `notification_url`:
 * si la config de la app de MP apunta a un dominio viejo, el aviso del pago
 * igual tiene que llegar a nuestro webhook.
 */
const mockQuery = jest.fn();
const mockCreateTransaction = jest.fn();
const mockGetCommissionRate = jest.fn().mockResolvedValue(0.03);
const mockPreferenceCreate = jest.fn().mockResolvedValue({
  id: 'pref-1',
  init_point: 'https://mp.com/checkout/1',
  sandbox_init_point: 'https://sandbox.mp.com/checkout/1',
});

jest.mock('../db/postgres-client', () => ({ query: (...a: any[]) => mockQuery(...a) }));
jest.mock('../models/transaction', () => ({
  createTransaction: (...a: any[]) => mockCreateTransaction(...a),
  getCommissionRate: (...a: any[]) => mockGetCommissionRate(...a),
}));
jest.mock('mercadopago', () => ({
  MercadoPagoConfig: jest.fn().mockImplementation(() => ({})),
  Preference: jest.fn().mockImplementation(() => ({ create: (...a: any[]) => mockPreferenceCreate(...a) })),
}));

describe('preferencia de MercadoPago para reservas', () => {
  beforeEach(() => {
    mockQuery.mockResolvedValue([
      { mp_access_token: 'APP_USR-proveedor', mp_token_expires_at: null },
    ]);
    mockPreferenceCreate.mockClear();
    delete process.env.MERCADOPAGO_WEBHOOK_URL;
    delete process.env.API_BASE_URL;
  });

  it('usa MERCADOPAGO_WEBHOOK_URL si está seteada', async () => {
    process.env.MERCADOPAGO_WEBHOOK_URL = 'https://api.club.com/api/webhooks/mercadopago';

    const { createReservationCheckout } = require('../services/mercadopago');
    await createReservationCheckout({
      reservationId: 42,
      providerId: 2,
      buyerId: 28,
      amount: 15000,
      title: 'Ceremonia',
      payerEmail: 'marta@example.com',
    });

    const body = mockPreferenceCreate.mock.calls[0][0].body;
    expect(body.notification_url).toBe('https://api.club.com/api/webhooks/mercadopago');
    expect(body.external_reference).toBe('reservation:42');
  });

  it('deriva la URL del backend si no está seteada', async () => {
    process.env.API_BASE_URL = 'https://clubsincronica-backend.onrender.com';

    const { createReservationCheckout } = require('../services/mercadopago');
    await createReservationCheckout({
      reservationId: 43,
      providerId: 2,
      buyerId: 28,
      amount: 15000,
      title: 'Ceremonia',
    });

    const body = mockPreferenceCreate.mock.calls[0][0].body;
    expect(body.notification_url).toBe(
      'https://clubsincronica-backend.onrender.com/api/webhooks/mercadopago'
    );
  });

  it('no rompe si no se puede deducir ninguna URL', async () => {
    const { createReservationCheckout } = require('../services/mercadopago');
    await createReservationCheckout({
      reservationId: 44,
      providerId: 2,
      buyerId: 28,
      amount: 15000,
      title: 'Ceremonia',
    });

    const body = mockPreferenceCreate.mock.calls[0][0].body;
    expect(body.notification_url).toBeUndefined();
    expect(body.external_reference).toBe('reservation:44');
  });
});
