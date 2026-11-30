/**
 * Envío de correo por la **Gmail API** (sólo HTTPS).
 *
 * ¿Por qué existe esto? Render en plan Free bloquea el tráfico saliente por
 * los puertos SMTP (25, 465 y 587), así que el SMTP de Gmail nunca llega a
 * salir del datacenter: la conexión se queda colgada y el correo no sale.
 * La Gmail API va por HTTPS, que sí está permitido, y el mensaje sale desde
 * la misma cuenta del club (`clubsincronica@gmail.com`), igual que con SMTP.
 *
 * Necesita (env):
 *   GOOGLE_CLIENT_ID      - OAuth client id de Google Cloud
 *   GOOGLE_CLIENT_SECRET  - OAuth client secret
 *   GOOGLE_REFRESH_TOKEN  - refresh token con scope gmail.send
 *
 * El `From` lo pone Gmail: es la cuenta del refresh token, siempre.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

let cachedToken: { accessToken: string; expiresAt: number } | null = null;

/** Devuelve `true` si hay credenciales para enviar por la Gmail API. */
export function isGmailApiConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN
  );
}

/** Renueva (y cachea) el access token a partir del refresh token. */
async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) {
    return cachedToken.accessToken;
  }

  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || '',
    client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN || '',
    grant_type: 'refresh_token',
  });

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Gmail API: no se pudo renovar el token (${res.status}) ${data?.error_description || data?.error || ''}`.trim()
    );
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(60, (Number(data.expires_in) || 3600) - 60) * 1000,
  };
  return cachedToken.accessToken;
}

function base64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildRawMessage(options: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): string {
  const headers = [
    `To: ${options.to}`,
    `Subject: ${options.subject}`,
    'MIME-Version: 1.0',
  ];

  if (!options.html) {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    return base64Url([...headers, '', options.text].join('\r\n'));
  }

  const boundary = `----club_sincronica_${Date.now().toString(36)}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);

  const body = [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    options.text,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    '',
    options.html,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return base64Url(body);
}

/**
 * Envía un correo por la Gmail API. Nunca lanza: devuelve `false` si falla,
 * para que un correo roto no tumbe el flujo de reservas.
 */
export async function sendViaGmailApi(options: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<boolean> {
  if (!isGmailApiConfigured()) {
    console.warn('[gmail] Gmail API no configurada (faltan GOOGLE_*).');
    return false;
  }

  try {
    const accessToken = await getAccessToken();
    const raw = buildRawMessage(options);

    const res = await fetch(SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `Gmail API ${res.status}: ${data?.error?.message || JSON.stringify(data?.error || data)}`
      );
    }

    console.log(
      `[gmail] enviado a ${options.to}: "${options.subject}" (id=${data?.id || '?'})`
    );
    return true;
  } catch (error: any) {
    console.error('[gmail] error al enviar:', error?.message || error);
    cachedToken = null; // el token pudo ser lo que falló: se renueva la próxima
    return false;
  }
}
