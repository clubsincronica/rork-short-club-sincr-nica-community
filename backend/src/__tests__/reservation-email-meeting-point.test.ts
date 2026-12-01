/**
 * Punto de encuentro en el email de confirmación:
 * - `includeLocationInEmail: false` → NO se filtra la ubicación.
 * - con coordenadas → link a Google Maps (+ imagen estática si hay API key).
 * - sin coordenadas → link con la dirección.
 */

const mockSendMail = jest.fn().mockResolvedValue({ messageId: 'test' });

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(() => ({
      sendMail: mockSendMail,
      verify: jest.fn().mockResolvedValue(true),
    })),
  },
}));

jest.mock('../services/gmail-api', () => ({
  isGmailApiConfigured: jest.fn(() => false),
  sendViaGmailApi: jest.fn().mockResolvedValue(true),
}));

const BASE = {
  guestName: 'Marta',
  guestEmail: 'marta@example.com',
  eventTitle: 'Yoga del Kin',
  eventDate: '2026-12-05',
  eventTime: '08:00',
  eventLocation: 'Av. Corrientes 1234, CABA',
  providerName: 'Club Sincrónica',
  numberOfSpots: 1,
  totalPrice: 200,
  status: 'confirmed' as const,
};

async function send(overrides: Record<string, unknown> = {}) {
  const { sendReservationEmail } = require('../services/email');
  await sendReservationEmail({ ...BASE, ...overrides });
  return mockSendMail.mock.calls[0][0];
}

beforeEach(() => {
  mockSendMail.mockClear();
  delete process.env.GOOGLE_MAPS_API_KEY;
  process.env.SMTP_USER = 'clubsincronica@gmail.com';
  process.env.SMTP_PASS = 'app-password-de-prueba';
});

describe('email de confirmación: punto de encuentro', () => {
  it('incluye dirección, punto de encuentro y link a Google Maps con coordenadas', async () => {
    const sent = await send({
      meetingPoint: 'Frente a la puerta del parque',
      latitude: -34.6037,
      longitude: -58.3816,
    });

    expect(sent.text).toContain('Dónde: Av. Corrientes 1234, CABA');
    expect(sent.text).toContain('Punto de encuentro: Frente a la puerta del parque');
    expect(sent.text).toContain('https://www.google.com/maps/search/?api=1&query=-34.6037,-58.3816');

    expect(sent.html).toContain('Punto de encuentro');
    expect(sent.html).toContain('Frente a la puerta del parque');
    expect(sent.html).toContain('maps/search/?api=1&query=-34.6037,-58.3816');
    // Sin API key no hay imagen estática, pero sí el link.
    expect(sent.html).not.toContain('staticmap');
  });

  it('arma el link con la dirección cuando no hay coordenadas', async () => {
    const sent = await send({ meetingPoint: 'Salón principal' });

    expect(sent.text).toContain('Punto de encuentro: Salón principal');
    expect(sent.text).toContain('https://maps.google.com/?q=Av.%20Corrientes%201234%2C%20CABA');
    expect(sent.text).not.toContain('staticmap');
  });

  it('embebe la imagen estática cuando hay GOOGLE_MAPS_API_KEY', async () => {
    process.env.GOOGLE_MAPS_API_KEY = 'clave-de-prueba';

    const sent = await send({ latitude: -34.6, longitude: -58.38 });

    expect(sent.html).toContain('maps.googleapis.com/maps/api/staticmap');
    expect(sent.html).toContain('clave-de-prueba');
    expect(sent.text).toContain('https://www.google.com/maps/search/?api=1&query=-34.6,-58.38');
  });

  it('NO filtra la ubicación cuando includeLocationInEmail es false', async () => {
    const sent = await send({
      includeLocationInEmail: false,
      meetingPoint: 'Frente a la puerta del parque',
      latitude: -34.6037,
      longitude: -58.3816,
    });

    expect(sent.text).not.toContain('Dónde:');
    expect(sent.text).not.toContain('Punto de encuentro');
    expect(sent.text).not.toContain('google.com/maps');
    expect(sent.html).not.toContain('Dónde');
    expect(sent.html).not.toContain('staticmap');

    // El resto del detalle sigue intacto.
    expect(sent.text).toContain('Evento: Yoga del Kin');
    expect(sent.text).toContain('Total:');
  });

  it('por defecto (sin el flag) sí incluye la ubicación', async () => {
    const sent = await send({ meetingPoint: 'Salón principal' });

    expect(sent.text).toContain('Dónde: Av. Corrientes 1234, CABA');
    expect(sent.text).toContain('Punto de encuentro: Salón principal');
  });
});
