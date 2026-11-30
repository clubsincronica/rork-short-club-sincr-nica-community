/**
 * Checkout de MercadoPago para reservas de eventos.
 *
 * Reusa el patrón de `routes/spaces.ts` (OAuth por vendedor / marketplace):
 * la preferencia se crea con el **access token del proveedor** (el anfitrión
 * del evento), así que el dinero entra directamente a la cuenta del proveedor
 * y la comisión de la plataforma se separa con `marketplace_fee`.
 */

import { MercadoPagoConfig, Preference } from 'mercadopago';
import { query } from '../db/postgres-client';
import { createTransaction, getCommissionRate } from '../models/transaction';

export interface ReservationCheckoutInput {
  reservationId: number;
  providerId: number;
  buyerId: number;
  amount: number;
  currency?: string;
  title: string;
  payerEmail?: string;
  payerName?: string;
  backUrls?: { success?: string; failure?: string; pending?: string };
}

export interface ReservationCheckoutResult {
  initPoint: string;
  sandboxInitPoint: string | undefined;
  preferenceId: string;
  appFeeAmount: number;
  providerAmount: number;
}

export class CheckoutError extends Error {
  status: number;
  code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * URL donde MercadoPago manda las notificaciones de pago.
 *
 * Se puede fijar con `MERCADOPAGO_WEBHOOK_URL`; si no está, se deriva de
 * `API_BASE_URL` (el backend en Render) para no depender de la config de la
 * app de MercadoPago, que puede apuntar a un dominio viejo.
 */
export function resolveWebhookUrl(): string | undefined {
  const explicit = process.env.MERCADOPAGO_WEBHOOK_URL;
  if (explicit) return explicit;

  const base = (
    process.env.API_BASE_URL ||
    process.env.BACKEND_URL ||
    process.env.APP_API_URL ||
    ''
  ).replace(/\/+$/, '');
  if (!base) return undefined;

  return `${base}/api/webhooks/mercadopago`;
}

/**
 * Crea la preferencia de MercadoPago para pagar una reserva.
 *
 * Falla con 402 si el proveedor todavía no vinculó su cuenta de MercadoPago,
 * o 409 si el token expiró.
 */
export async function createReservationCheckout(
  input: ReservationCheckoutInput
): Promise<ReservationCheckoutResult> {
  const {
    reservationId,
    providerId,
    buyerId,
    amount,
    currency = 'ARS',
    title,
    payerEmail,
    payerName,
    backUrls,
  } = input;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new CheckoutError(
      'invalid_amount',
      'La reserva no tiene un importe válido para cobrar.'
    );
  }

  // Token del proveedor (marketplace OAuth).
  const vendorRows: any = await query(
    `SELECT mp_access_token, mp_token_expires_at FROM users WHERE id = $1`,
    [providerId]
  );
  const vendor = vendorRows[0];
  if (!vendor || !vendor.mp_access_token) {
    throw new CheckoutError(
      'vendor_not_connected',
      'El organizador todavía no vinculó su cuenta de MercadoPago.',
      402
    );
  }
  if (vendor.mp_token_expires_at && new Date(vendor.mp_token_expires_at) < new Date()) {
    throw new CheckoutError(
      'vendor_token_expired',
      'El token de MercadoPago del organizador expiró: que lo reconecte.',
      402
    );
  }

  const commissionRate = await getCommissionRate();
  const appFeeAmount = Math.round(amount * commissionRate * 100) / 100;
  const providerAmount = Math.round((amount - appFeeAmount) * 100) / 100;

  const items = [
    {
      id: reservationId.toString(),
      title,
      quantity: 1,
      currency_id: currency,
      unit_price: amount,
    },
  ];

  const payer: any = {};
  if (payerEmail) payer.email = payerEmail;
  if (payerName) payer.name = payerName;

  const vendorMpClient = new MercadoPagoConfig({ accessToken: vendor.mp_access_token });
  const vendorMpPreference = new Preference(vendorMpClient);

  // MercadoPago manda la notificación del pago a este `notification_url`.
  // Lo ponemos en CADA preferencia (y no sólo en la config de la app) para
  // no depender de que esa config apunte a nuestro dominio.
  const notificationUrl = resolveWebhookUrl();

  const result = await vendorMpPreference.create({
    body: {
      items,
      ...(Object.keys(payer).length ? { payer } : {}),
      marketplace_fee: appFeeAmount,
      back_urls: backUrls || {},
      auto_return: 'approved' as const,
      // Referencia externa = id de la reserva. El webhook la usa para confirmar.
      external_reference: `reservation:${reservationId}`,
      ...(notificationUrl ? { notification_url: notificationUrl } : {}),
    },
  });

  await createTransaction({
    paymentProvider: 'mercadopago',
    paymentId: result.id!.toString(),
    status: 'pending',
    amount,
    currency,
    buyerId,
    providerId,
    bookingId: reservationId,
    metadata: { resource: 'reservation' },
    appFeeAmount,
    providerAmount,
  });

  return {
    initPoint: result.init_point || '',
    sandboxInitPoint: result.sandbox_init_point,
    preferenceId: result.id!.toString(),
    appFeeAmount,
    providerAmount,
  };
}
