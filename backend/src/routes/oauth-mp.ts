import express, { Request, Response } from 'express';
import { authenticateJWT } from '../middleware/security';
import * as db from '../db/postgres-client';

const router = express.Router();

const MP_AUTH_BASE = 'https://auth.mercadopago.com/authorization';
const MP_TOKEN_URL = 'https://api.mercadopago.com/oauth/token';

const CALLBACK_PATH = '/api/oauth/mp/callback';

/**
 * Resuelve el `redirect_uri` del OAuth de MercadoPago.
 *
 * Tiene que coincidir EXACTAMENTE con el callback registrado en el panel de
 * MercadoPago, así que la fuente de verdad es `MERCADOPAGO_REDIRECT_URI`.
 * Si no está seteado, lo derivamos del host de la request (el propio API),
 * que en prod es `clubsincronica-backend.onrender.com`.
 */
function resolveRedirectUri(req: Request): string {
  const fromEnv = process.env.MERCADOPAGO_REDIRECT_URI;
  if (fromEnv) return fromEnv;

  const host = req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  return `${proto}://${host}${CALLBACK_PATH}`;
}

/**
 * Destino final tras vincular la cuenta. Preferimos el origin que pasó el
 * front (via `state`) porque el redirect de MercadoPago es un GET de browser
 * y no siempre manda Referer.
 */
function resolveSuccessUrl(stateOrigin: string | undefined): string {
  const fromEnv = process.env.MERCADOPAGO_SUCCESS_REDIRECT;

  // Un origin explícito del front manda sobre el env (evita dominios muertos).
  if (stateOrigin && /^https?:\/\/[^/]+$/.test(stateOrigin)) {
    return `${stateOrigin}/mp-connected`;
  }

  if (fromEnv && /^https?:\/\/[^/]+$/.test(fromEnv)) {
    return fromEnv.endsWith('/mp-connected') ? fromEnv : `${fromEnv}/mp-connected`;
  }

  return 'https://clubsincronica-beta-testing.expo.app/mp-connected';
}

// ─── GET /api/oauth/mp/connect ────────────────────────────────────────────────
// Vendor calls this (authenticated). Returns the MP authorization URL.
// The frontend opens it in a browser/WebView.
router.get('/connect', authenticateJWT, (req: any, res: Response) => {
  const appId = process.env.MERCADOPAGO_APP_ID;
  const redirectUri = resolveRedirectUri(req);

  if (!appId) {
    return res.status(500).json({ error: 'MERCADOPAGO_APP_ID must be set in environment variables.' });
  }

  // `state` carries the vendor's user ID so the callback knows who to update,
  // más el origin del front para poder volver a la app al terminar.
  const requestedOrigin = (req.query?.origin as string) || req.get('origin') || '';
  const state = Buffer.from(
    JSON.stringify({ userId: req.user.userId, origin: requestedOrigin })
  ).toString('base64url');

  const url = `${MP_AUTH_BASE}?response_type=code&client_id=${appId}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;

  res.json({ url, redirect_uri: redirectUri });
});

// ─── GET /api/oauth/mp/callback ───────────────────────────────────────────────
// MercadoPago redirects here after vendor approves.
// Exchange `code` for access_token and store it against the vendor's user row.
router.get('/callback', async (req: Request, res: Response) => {
  const { code, state, error } = req.query as Record<string, string>;

  if (error) {
    return res.status(400).send(`MercadoPago authorization denied: ${error}`);
  }

  if (!code || !state) {
    return res.status(400).json({ error: 'Missing code or state parameter' });
  }

  let userId: number;
  let stateOrigin: string | undefined;
  try {
    const decoded = JSON.parse(Buffer.from(state, 'base64url').toString());
    userId = parseInt(decoded.userId, 10);
    if (!userId || isNaN(userId)) throw new Error('invalid userId');
    stateOrigin = typeof decoded.origin === 'string' ? decoded.origin : undefined;
  } catch {
    return res.status(400).json({ error: 'Invalid state parameter' });
  }

  const clientId = process.env.MERCADOPAGO_APP_ID;
  const clientSecret = process.env.MERCADOPAGO_CLIENT_SECRET;
  const redirectUri = resolveRedirectUri(req);

  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'MERCADOPAGO_APP_ID and MERCADOPAGO_CLIENT_SECRET must be set.' });
  }

  try {
    const tokenRes = await fetch(MP_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      const err = await tokenRes.text();
      console.error('MP token exchange failed:', err);
      return res.status(502).json({ error: 'Failed to exchange code with MercadoPago', detail: err });
    }

    const tokenData: any = await tokenRes.json();
    const { access_token, refresh_token, expires_in } = tokenData;

    const expiresAt = new Date(Date.now() + (expires_in || 15552000) * 1000); // default 180 days

    await db.query(
      `UPDATE users
         SET mp_access_token     = $1,
             mp_refresh_token    = $2,
             mp_token_expires_at = $3,
             updated_at          = NOW()
       WHERE id = $4`,
      [access_token, refresh_token ?? null, expiresAt, userId]
    );

    // Redirect to a success page in the app (la web /mp-connected).
    const successUrl = resolveSuccessUrl(stateOrigin);
    console.log(`MP OAuth OK → user ${userId} → redirect ${successUrl}`);
    res.redirect(successUrl);
  } catch (err: any) {
    console.error('MP OAuth callback error:', err);
    res.status(500).json({ error: 'Internal error during MP OAuth exchange' });
  }
});

// ─── GET /api/oauth/mp/status ─────────────────────────────────────────────────
// Returns whether the authenticated vendor has a valid MP token.
router.get('/status', authenticateJWT, async (req: any, res: Response) => {
  try {
    const rows: any = await db.query(
      `SELECT mp_access_token, mp_token_expires_at FROM users WHERE id = $1`,
      [req.user.userId]
    );
    const user = rows[0];
    if (!user || !user.mp_access_token) {
      return res.json({ connected: false });
    }
    const expired = user.mp_token_expires_at && new Date(user.mp_token_expires_at) < new Date();
    res.json({ connected: !expired, expiresAt: user.mp_token_expires_at });
  } catch (err) {
    console.error('MP status check error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ─── DELETE /api/oauth/mp/disconnect ──────────────────────────────────────────
// Revokes the stored token (vendor disconnects their MP account).
router.delete('/disconnect', authenticateJWT, async (req: any, res: Response) => {
  try {
    await db.query(
      `UPDATE users SET mp_access_token = NULL, mp_refresh_token = NULL, mp_token_expires_at = NULL, updated_at = NOW() WHERE id = $1`,
      [req.user.userId]
    );
    res.json({ disconnected: true });
  } catch (err) {
    console.error('MP disconnect error:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

export default router;
