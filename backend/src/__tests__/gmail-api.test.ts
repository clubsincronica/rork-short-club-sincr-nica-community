/**
 * El envío por Gmail API (HTTPS) es el camino principal: en el hosting los
 * puertos SMTP están bloqueados y el SMTP nunca sale del datacenter.
 */

const mockFetch = jest.fn();

(global as any).fetch = mockFetch;

describe('Gmail API', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    process.env.GOOGLE_CLIENT_ID = 'client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
    process.env.GOOGLE_REFRESH_TOKEN = 'refresh-token';
  });

  it('renueva el access token y manda el mensaje', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'access-123', expires_in: 3600 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg-1' }),
      });

    const { sendViaGmailApi, isGmailApiConfigured } = require('../services/gmail-api');
    expect(isGmailApiConfigured()).toBe(true);

    const ok = await sendViaGmailApi({
      to: 'invitado@example.com',
      subject: 'Reserva confirmada',
      text: 'Hola',
      html: '<p>Hola</p>',
    });

    expect(ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    const [tokenUrl, tokenInit] = mockFetch.mock.calls[0];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    expect(String(tokenInit.body)).toContain('refresh_token=refresh-token');

    const [sendUrl, sendInit] = mockFetch.mock.calls[1];
    expect(sendUrl).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect(sendInit.headers.Authorization).toBe('Bearer access-123');
    expect(JSON.parse(sendInit.body).raw).toBeTruthy();
  });

  it('no rompe cuando la API falla', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'Gmail API has not been used in project' } }),
    });

    const { sendViaGmailApi } = require('../services/gmail-api');
    const ok = await sendViaGmailApi({
      to: 'invitado@example.com',
      subject: 'x',
      text: 'y',
    });
    expect(ok).toBe(false);
  });
});
