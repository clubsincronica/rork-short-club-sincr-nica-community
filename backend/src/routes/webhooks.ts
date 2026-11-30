
import express, { Request, Response } from 'express';
import Stripe from 'stripe';
import crypto from 'crypto';
import { MercadoPagoConfig, Payment as MPPayment } from 'mercadopago';
import { updateTransactionStatus } from '../models/transaction';
import { isProduction } from '../config/env';

const router = express.Router();

// MercadoPago client — SDK v2
const mpAccessToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
const mpClient = mpAccessToken ? new MercadoPagoConfig({ accessToken: mpAccessToken }) : null;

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
  // Validate MercadoPago HMAC-SHA256 signature
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  // Signature verification is REQUIRED in production.
  if (!secret) {
    if (isProduction()) {
      return res.status(500).send('MERCADOPAGO_WEBHOOK_SECRET not set in production — rejecting unverified webhook');
    }
    console.warn('MERCADOPAGO_WEBHOOK_SECRET not set — skipping signature verification (development only)');
  } else {
    const xSignature = req.headers['x-signature'] as string | undefined;
    const xRequestId = req.headers['x-request-id'] as string | undefined;
    const dataId = req.body?.data?.id?.toString() ?? '';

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

    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1))) {
      console.error('MercadoPago webhook: signature verification failed');
      return res.status(400).send('Invalid signature');
    }
  }

  // MercadoPago sends payment notifications here
  console.log('MercadoPago webhook received:', req.body);
  try {
    // MercadoPago sends topic and id, you may need to fetch payment status
    const { data, type } = req.body;
    if (type === 'payment' && data && data.id) {
      // Fetch payment details from MercadoPago API using SDK v2
      const paymentId = data.id.toString();
      let status = req.body.action || 'unknown';
      try {
        if (mpClient) {
          const mpPayment = new MPPayment(mpClient);
          const payment = await mpPayment.get({ id: paymentId });
          status = payment.status || status;
        } else {
          console.warn('MERCADOPAGO_ACCESS_TOKEN not set — skipping MercadoPago API fetch in webhook');
        }
      } catch (err) {
        console.warn('MercadoPago API fetch failed:', err);
      }
      await updateTransactionStatus('mercadopago', paymentId, status);

      // Si el pago corresponde a una reserva de evento, la confirmamos:
      // liberamos el cupo, avisamos al cliente y mandamos el email.
      if (status === 'approved') {
        await confirmReservationFromPayment(paymentId);
      }
    }
  } catch (err) {
    console.error('Failed to update transaction status for MercadoPago:', err);
  }
  res.sendStatus(200);
});

/**
 * Confirma la reserva asociada a un pago de MercadoPago aprobado.
 *
 * La reserva se localiza por `transactions.booking_id` (la transacción que
 * se creó junto al checkout). Es idempotente: si ya estaba confirmada,
 * no vuelve a sumar cupos ni a mandar el email.
 */
async function confirmReservationFromPayment(paymentId: string) {
  const { query } = require('../db/postgres-client');
  const ReservationModel = require('../models/reservation');
  const { sendReservationEmail } = require('../services/email');

  try {
    const txRows: any[] = await query(
      `SELECT booking_id, metadata, amount FROM transactions
       WHERE payment_provider = 'mercadopago' AND payment_id = $1 LIMIT 1`,
      [paymentId]
    );
    const tx = txRows[0];
    if (!tx || !tx.booking_id) return;

    let metadata: any = {};
    try {
      metadata = typeof tx.metadata === 'string' ? JSON.parse(tx.metadata) : (tx.metadata || {});
    } catch {
      metadata = {};
    }
    if (metadata?.resource !== 'reservation') return;

    const reservationId = Number(tx.booking_id);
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

    try {
      await query(
        `INSERT INTO notifications (user_id, title, message, type) VALUES ($1, $2, $3, $4)`,
        [
          reservation.user_id,
          'Reserva confirmada',
          `Tu reserva para "${reservation.event_title}" fue confirmada. ¡Te esperamos!`,
          'reservation',
        ]
      );
    } catch (err: any) {
      console.error('[webhook] no se pudo crear la notificación:', err?.message);
    }

    await sendReservationEmail({
      guestName: reservation.user_name || 'Alguien',
      guestEmail: reservation.user_email || '',
      eventTitle: reservation.event_title || 'Evento',
      eventDate: reservation.event_date || '',
      eventTime: reservation.event_start_time || '',
      eventLocation: reservation.event_location || '',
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
