/**
 * La firma de los correos salientes no es opcional:
 * todos los correos llevan "Equipo de Club Sincrónica" y la firma "Ozzy".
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

describe('firma de los correos', () => {
  beforeEach(() => {
    mockSendMail.mockClear();
    process.env.SMTP_USER = 'clubsincronica@gmail.com';
    process.env.SMTP_PASS = 'app-password-de-prueba';
  });

  it('firma el correo con el equipo del club y con Ozzy', async () => {
    const { sendMail } = require('../services/email');

    const ok = await sendMail({
      to: 'invitado@example.com',
      subject: 'Reserva confirmada',
      text: 'Hola, tu reserva está confirmada.',
      html: '<p>Hola, tu reserva está confirmada.</p>',
    });

    expect(ok).toBe(true);
    expect(mockSendMail).toHaveBeenCalledTimes(1);

    const sent = mockSendMail.mock.calls[0][0];
    expect(sent.from).toContain('clubsincronica@gmail.com');
    expect(sent.text).toContain('Equipo de Club Sincrónica');
    expect(sent.text).toContain('Ozzy');
    expect(sent.html).toContain('Equipo de Club Sincrónica');
    expect(sent.html).toContain('Ozzy');
  });

  it('firma también los correos que no traen html', async () => {
    const { sendMail } = require('../services/email');

    await sendMail({
      to: 'invitado@example.com',
      subject: 'Aviso',
      text: 'Hola',
    });

    const sent = mockSendMail.mock.calls[0][0];
    expect(sent.text).toContain('Equipo de Club Sincrónica');
    expect(sent.text).toContain('Ozzy');
  });

  it('usa la Gmail API cuando está configurada y firma igual', async () => {
    const gmail = require('../services/gmail-api');
    gmail.isGmailApiConfigured.mockReturnValue(true);
    gmail.sendViaGmailApi.mockResolvedValue(true);

    const { sendMail } = require('../services/email');
    const ok = await sendMail({
      to: 'invitado@example.com',
      subject: 'Reserva confirmada',
      text: 'Hola',
      html: '<p>Hola</p>',
    });

    expect(ok).toBe(true);
    expect(gmail.sendViaGmailApi).toHaveBeenCalledTimes(1);
    expect(mockSendMail).not.toHaveBeenCalled();

    const sent = gmail.sendViaGmailApi.mock.calls[0][0];
    expect(sent.text).toContain('Equipo de Club Sincrónica');
    expect(sent.text).toContain('Ozzy');
    expect(sent.html).toContain('Equipo de Club Sincrónica');
    expect(sent.html).toContain('Ozzy');

    gmail.isGmailApiConfigured.mockReturnValue(false);
  });

  it('pausa el SMTP cuando el servidor no responde (no espera en cada request)', async () => {
    // Módulo limpio: el transporter se cachea a nivel de módulo.
    jest.resetModules();

    const gmail = require('../services/gmail-api');
    gmail.isGmailApiConfigured.mockReturnValue(false);

    const transporter = {
      sendMail: jest
        .fn()
        .mockRejectedValue(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })),
      verify: jest.fn(),
    };
    const nodemailer = require('nodemailer');
    nodemailer.default.createTransport.mockReturnValue(transporter);

    const { sendMail } = require('../services/email');

    const first = await sendMail({ to: 'a@example.com', subject: '1', text: 'x' });
    expect(first).toBe(false);
    expect(transporter.sendMail).toHaveBeenCalledTimes(1);

    // Segundo envío: ya está en pausa, no vuelve a intentar (no cuelga).
    const second = await sendMail({ to: 'b@example.com', subject: '2', text: 'y' });
    expect(second).toBe(false);
    expect(transporter.sendMail).toHaveBeenCalledTimes(1);

    gmail.isGmailApiConfigured.mockReturnValue(false);
  });
});
