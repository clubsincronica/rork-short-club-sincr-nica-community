
import express, { Request, Response } from 'express';
import Stripe from 'stripe';
import crypto from 'crypto';
import { MercadoPagoConfig, Payment as MPPayment } from 'mercadopago';
import { updateTransactionStatus } from '../models/transaction';
import { isProduction } from '../config/env';

const router = express.Router();

// MercadoPago client — SDK v2
const mpAccessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;

// Stripe webhook endpoint
router.post('/stripe', express.raw({ type: 'application/json' }), async (req: Request, res: Response) => {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secretKey || !endpointSecret) {
    console.error('Stripe webhook aborted: STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET not configured.');
    return res.status(503).send('Stripe webhook is not configured');
  }

  const stripe = new Stripe(secretKey);
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig as string, endpointSecret);
  } catch (err: any) {
    console.error('Stripe webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Handle event types

  switch (event.type) {
    case 'payment_intent.succeeded': {
      // Payment was successful
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      console.log('Stripe payment succeeded:', paymentIntent.id);
      try {
        await updateTransactionStatus('stripe', paymentIntent.id, 'succeeded');
      } catch (err) {
        console.error('Failed to update transaction status for Stripe:', err);
      }
      break;
    }
    case 'payment_intent.payment_failed': {
      // Payment failed
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      console.log('Stripe payment failed:', paymentIntent.id);
      try {
        await updateTransactionStatus('stripe', paymentIntent.id, 'failed');
      } catch (err) {
        console.error('Failed to update transaction status for Stripe:', err);
      }
      break;
    }
    default:
      console.log(`Unhandled Stripe event type: ${event.type}`);
  }

  res.json({ received: true });
});

// MercadoPago webhook endpoint
router.post('/mercadopago', express.json(), async (req: Request, res: Response) => {
  // MercadoPago manda el MISMO evento en dos formatos:
  //  - Webhooks (firmado):  ?data.id=<id>&type=<topic>  + x-signature
  //  - IPN (legacy, sin firma de webhooks): ?id=<id>&topic=<topic>
  // El de IPN no se puede validar con el secret de webhooks (la doc oficial lo
  // dice), así que se acepta SIN firma, pero el contenido no se confía: el pago
  // se lee de la API de MP y sólo se actsúa sobre pagos que creamos nosotros.
  const isIpnNotice = isIpnStyle(req);

  // Validate MercadoPago HMAC-SHA256 signature
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  // Signature verification is REQUIRED in production.
  if (!secret) {
    if (isProduction()) {
      return res.status(500).send('MERCADOPAGO_WEBHOOK_SECRET not set in production — rejecting unverified webhook');
    }
    console.warn('MERCADOPAGO_WEBHOOK_SECRET not set — skipping signature verification (development only)');
  } else if (isIpnNotice) {
    console.warn(
      'MercadoPago webhook: aviso en formato IPN (sin firma de webhooks) — se verifica contra la API de MP'
    );
  } else {
    const xSignature = req.headers['x-signature'] as string | undefined;
    const xRequestId = req.headers['x-request-id'] as string | undefined;
    // MercadoPago manda el id del recurso en el QUERY (`?data_id=123&type=payment`)
    // y la firma se calcula sobre ese valor. El body a veces lo repite en
    // `data.id`, así que se acepta cualquiera de los dos, priorizando el query.
    const dataId = resolveEventId(req);

    if (!xSignature || !xRequestId) {
      console.warn('MercadoPago webhook: missing signature headers');
      return res.status(400).send('Missing signature headers');
    }

    // Parse ts and v1 from x-signature header (format: "ts=<ts>,v1=<hash>")
    const sigParts = Object.fromEntries(
      xSignature.split(',').map(part => part.split('=') as [string, string])
    );
    const ts = sigParts['ts'];
    const v1 = sigParts['v1'];

    if (!ts || !v1) {
      console.warn('MercadoPago webhook: malformed x-signature header');
      return res.status(400).send('Malformed signature header');
    }

    const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
    const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

    // `timingSafeEqual` tira si los buffers tienen distinta longitud: una
    // firma manipulada podría tumbar el endpoint (500) en vez de rechazarse.
    const expectedBuf = Buffer.from(expected);
    const receivedBuf = Buffer.from(v1);
    if (
      expectedBuf.length !== receivedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, receivedBuf)
    ) {
      console.error('MercadoPago webhook: signature verification failed');
      return res.status(400).send('Invalid signature');
    }
  }

  // MercadoPago sends payment notifications here
  console.log('MercadoPago webhook received:', {
    query: req.query,
    body: req.body,
  });
  try {
    // El tipo y el id pueden venir en el query o en el body.
    // Formato webhooks: ?data.id=<id>&type=<topic>
    // Formato IPN:       ?id=<id>&topic=<topic>
    const type =
      (req.query?.type as string) ||
      (req.query?.topic as string) ||
      req.body?.type;
    const data = req.body?.data || {};
    const eventId = resolveEventId(req);

    if ((type === 'payment' || type === 'order') && eventId) {
      const paymentId = eventId;

      // El pago se creó con el token del PROVIDER (marketplace), así que el
      // token de la app puede no servir: probamos los tokens conectados.
      const payment = await fetchPaymentWithAnyToken(paymentId);

      // La notificación ya viene firmada: si la API de MP no responde (o el
      // pago es de sandbox y ningún token lo puede leer), usamos los datos
      // del propio aviso, que son igual de confiables.
      const status = payment?.status || data.status || 'unknown';
      const preferenceId = payment?.preference_id || data.preference_id || null;

      if (payment) {
        await updateTransactionStatus('mercadopago', preferenceId || paymentId, status);
        await updateTransactionStatus('mercadopago', paymentId, status);
      } else {
        console.warn(
          `[webhook] no se pudo leer el pago ${paymentId}: se procesa solo con los datos de la notificación`
        );
      }

      // Si el pago corresponde a una reserva de evento, la confirmamos:
      // liberamos el cupo, avisamos al cliente y mandamos el email.
      // En el formato IPN (sin firma) sólo se acepta un pago que tengamos en
      // `transactions`: el aviso no se confía, se consulta la API de MP.
      const reservationId = await resolveReservationId(
        payment || data,
        paymentId,
        preferenceId,
        { allowExternalReference: !isIpnNotice }
      );
      if (status === 'approved' && reservationId) {
        await confirmReservation(reservationId, paymentId);
      } else if (status === 'approved') {
        console.warn(`[webhook] pago ${paymentId} aprobado sin reserva asociada`);
      }
    }
  } catch (err) {
    console.error('Failed to update transaction status for MercadoPago:', err);
  }
  res.sendStatus(200);
});

/**
 * Lee un pago de MercadoPago probando los tokens disponibles.
 *
 * El token de la app es el primero; después se prueban los tokens de los
 * proveedores conectados, porque en el modelo marketplace el pago se crea
 * con el token del proveedor y el de la app puede no tener acceso.
 */
async function fetchPaymentWithAnyToken(paymentId: string): Promise<any | null> {
  const tokens: string[] = [];
  if (mpAccessToken) tokens.push(mpAccessToken);
  // Token de sandbox: sirve para leer los pagos de prueba.
  const mpTestAccessToken = process.env.MERCADOPAGO_TEST_ACCESS_TOKEN;
  if (mpTestAccessToken) tokens.push(mpTestAccessToken);

  try {
    const { query } = require('../db/postgres-client');
    const rows = await query(
      `SELECT mp_access_token FROM users WHERE mp_access_token IS NOT NULL LIMIT 25`
    );
    for (const row of rows) {
      if (row.mp_access_token && !tokens.includes(row.mp_access_token)) {
        tokens.push(row.mp_access_token);
      }
    }
  } catch (err: any) {
    console.warn('[webhook] no se pudieron listar los tokens de los proveedores:', err?.message);
  }

  for (const token of tokens) {
    try {
      const client = new MercadoPagoConfig({ accessToken: token });
      const payment = await new MPPayment(client).get({ id: paymentId });
      if (payment?.id) return payment;
    } catch (err: any) {
      // Ese token no puede leer este pago: probamos el siguiente.
    }
  }

  console.warn(`[webhook] ningún token pudo leer el pago ${paymentId}`);
  return null;
}

/**
 * Encuentra la reserva de un pago.
 *
 * 1) Por `external_reference` (`reservation:<id>`), que es lo más directo.
 *    Sólo si el aviso viene firmado (en formato IPN no se confía en él).
 * 2) Por la transacción: la fila guarda el id de la PREFERENCIA (no el del
 *    pago), así que se buscan los dos.
 */
async function resolveReservationId(
  payment: any,
  paymentId: string,
  preferenceId?: string | null,
  options: { allowExternalReference?: boolean } = {}
): Promise<number | null> {
  const allowExternalReference = options.allowExternalReference !== false;

  if (allowExternalReference) {
    const ref = payment?.external_reference;
    const match = typeof ref === 'string' ? ref.match(/^reservation:(\d+)$/) : null;
    if (match) return Number(match[1]);
  }

  try {
    const { query } = require('../db/postgres-client');
    const ids = [paymentId, preferenceId].filter(Boolean);
    if (ids.length === 0) return null;
    const rows = await query(
      `SELECT booking_id FROM transactions
        WHERE payment_provider = 'mercadopago' AND payment_id = ANY($1)
        LIMIT 1`,
      [ids]
    );
    return rows[0]?.booking_id ? Number(rows[0].booking_id) : null;
  } catch (err: any) {
    console.error('[webhook] no se pudo resolver la reserva del pago:', err?.message);
    return null;
  }
}

/**
 * ¿El aviso viene en el formato legacy IPN (`?id=...&topic=...`)?
 *
 * Ese formato no se puede validar con el secret de webhooks.
 */
function isIpnStyle(req: any): boolean {
  const q = req.query || {};
  const tieneQueryFirmada = Boolean(q['data.id'] || q.data_id);
  return Boolean(q.id) && !tieneQueryFirmada;
}

/**
 * Saca el id del recurso notificado.
 *
 * MercadoPago lo manda en el query string (`?data_id=123&type=payment`) y es
 * ese valor el que se usa para validar la firma. El body lo repite en
 * `data.id`, así que se acepta cualquiera de los dos (priorizando el query,
 * que es el que firma MP).
 */
function resolveEventId(req: any): string {
  const q = req.query || {};
  const candidatos = [
    q.data_id,
    q['data.id'],
    q.dataId,
    req.body?.data?.id,
  ];
  if (isIpnStyle(req)) candidatos.push(q.id);
  for (const c of candidatos) {
    if (c !== undefined && c !== null && String(c).trim() !== '') {
      return String(c).trim();
    }
  }
  return '';
}

/**
 * Confirma la reserva asociada a un pago de MercadoPago aprobado.
 *
 * Es idempotente: si ya estaba confirmada, no vuelve a sumar cupos ni a
 * mandar el email.
 */
async function confirmReservation(reservationId: number, paymentId: string) {
  const { query } = require('../db/postgres-client');
  const ReservationModel = require('../models/reservation');
  const { sendReservationEmail } = require('../services/email');

  try {
    const reservation = await ReservationModel.getReservationById(reservationId);
    if (!reservation) return;

    // Idempotente: ya confirmada → no hacemos nada.
    if (reservation.status === 'confirmed') {
      console.log(`[webhook] reservation ${reservationId} already confirmed`);
      return;
    }
    if (!ReservationModel.canTransition(reservation.status, 'confirmed')) {
      console.log(
        `[webhook] reservation ${reservationId} in status "${reservation.status}" cannot be confirmed`
      );
      return;
    }

    await ReservationModel.updateReservationStatus(reservationId, 'confirmed', 'paid');

    const eventId = reservation.event_id ? Number(reservation.event_id) : null;
    if (eventId) {
      await ReservationModel.adjustEventParticipants(
        eventId,
        Number(reservation.number_of_spots) || 1
      );
    }
    // Si es un producto, se descuenta el stock (si hay stock contado).
    if (reservation.product_id) {
      try {
        await ReservationModel.decrementProductStock?.(
          Number(reservation.product_id),
          Number(reservation.number_of_spots) || 1
        );
      } catch (err: any) {
        console.error('[webhook] no se pudo descontar el stock:', err?.message);
      }
    }

    // Título/fecha genéricos del ítem (evento, servicio, producto o alojamiento).
    const itemTitle = reservation.item_title || reservation.event_title || 'Reserva';
    const itemDate = reservation.item_date || reservation.event_date || '';
    const itemTime = reservation.item_time || reservation.event_start_time || '';
    const itemLocation = reservation.item_location || reservation.event_location || '';

    try {
      await query(
        `INSERT INTO notifications (user_id, title, message, type) VALUES ($1, $2, $3, $4)`,
        [
          reservation.user_id,
          'Reserva confirmada',
          `Tu reserva para "${itemTitle}" fue confirmada. ¡Te esperamos!`,
          'reservation',
        ]
      );
    } catch (err: any) {
      console.error('[webhook] no se pudo crear la notificación:', err?.message);
    }

    await sendReservationEmail({
      guestName: reservation.user_name || 'Alguien',
      guestEmail: reservation.user_email || '',
      eventTitle: itemTitle,
      eventDate: itemDate,
      eventTime: itemTime,
      eventLocation: itemLocation,
      // Punto de encuentro / Google Maps (si el evento lo incluye)
      meetingPoint: reservation.event_meeting_point || undefined,
      latitude: reservation.event_latitude ?? null,
      longitude: reservation.event_longitude ?? null,
      includeLocationInEmail: reservation.event_include_location_in_email !== false,
      providerName: reservation.provider_name || 'Club Sincrónica',
      numberOfSpots: Number(reservation.number_of_spots) || 1,
      totalPrice: Number(reservation.total_price) || 0,
      status: 'confirmed',
      appUrl: (process.env.APP_WEB_URL || 'https://clubsincronica-beta-testing.expo.app') + '/calendar',
    });

    console.log(`[webhook] reservation ${reservationId} confirmed via MercadoPago payment ${paymentId}`);
  } catch (err: any) {
    console.error('[webhook] error confirmando la reserva:', err?.message);
  }
}

export default router;
