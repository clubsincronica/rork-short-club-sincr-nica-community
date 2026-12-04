/**
 * Comisiones de la app (2026-12-04, pedido de Mati).
 *
 * Cuando alguien pone un precio, tiene que poder ver de entrada cuánto
 * va a cobrar de verdad: no es lo mismo $40.000 que $37.600.
 *
 * Hay DOS comisiones, y son de distinta naturaleza:
 *
 *  1. **Comisión de la app (2%)**: la retiene la plataforma para sostener el
 *     club (infraestructura, moderación, gestión de reservas y mensajes).
 *     Este valor es el que el admin puede cambiar desde el panel
 *     (`platform_settings.commission_rate`), así que la app lo lee del
 *     backend (`GET /api/settings/commission`) y muestra SIEMPRE el real.
 *
 *  2. **Comisión de Mercado Pago (4%)**: no la cobra la app, la descuenta
 *     Mercado Pago al procesar el pago de la reserva.
 *
 * Las dos se calculan sobre el precio entered y se restan del bruto:
 *   neto = precio - (precio × 2%) - (precio × 4%)
 *
 * Este archivo es la fuente de verdad del front. Si el admin cambia la
 * comisión de la plataforma, el endpoint público lo refleja y esta caja
 * muestra el número correcto.
 */

/** Comisión de la app: valor por defecto si el backend no responde. */
export const DEFAULT_APP_COMMISSION_RATE = 0.02;

/** Comisión de Mercado Pago por procesar el pago. */
export const MARKETPLACE_COMMISSION_RATE = 0.04;

/** De dónde sale cada comisión (se muestra debajo del número). */
export const APP_COMMISSION_REASON =
  'Comisión de la app: sostiene el club (reservas, mensajes, moderación y hosting).';
export const MARKETPLACE_COMMISSION_REASON =
  'Comisión de Mercado Pago: el costo de procesar el pago de la reserva.';

export type CommissionBreakdown = {
  /** Precio que puso la persona. */
  gross: number;
  /** Comisión de la app (2% por defecto). */
  appFee: number;
  /** Comisión de Mercado Pago (4%). */
  marketplaceFee: number;
  /** Suma de las dos comisiones. */
  totalFees: number;
  /** Total de comisión, en porcentaje (0.06 = 6%). */
  totalRate: number;
  /** Lo que queda para la persona. */
  net: number;
};

/**
 * Calcula el desglose de comisiones de un precio.
 *
 * `appRate` se puede pasar con el valor real que devuelve el backend; si
 * no, se usa {@link DEFAULT_APP_COMMISSION_RATE}.
 */
export function calculateCommissions(
  price: number | string | undefined | null,
  appRate: number = DEFAULT_APP_COMMISSION_RATE
): CommissionBreakdown {
  const parsed = typeof price === 'number' ? price : parseFloat(String(price ?? ''));
  const gross = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

  const safeAppRate =
    Number.isFinite(appRate) && appRate >= 0 && appRate <= 1
      ? appRate
      : DEFAULT_APP_COMMISSION_RATE;
  const marketplaceRate = MARKETPLACE_COMMISSION_RATE;

  const appFee = gross * safeAppRate;
  const marketplaceFee = gross * marketplaceRate;
  const totalFees = appFee + marketplaceFee;

  return {
    gross,
    appFee,
    marketplaceFee,
    totalFees,
    totalRate: safeAppRate + marketplaceRate,
    net: gross - totalFees,
  };
}

/** `'0.02'` -> `'2%'` (sin decimales si es entero). */
export function formatRate(rate: number): string {
  if (!Number.isFinite(rate)) return '0%';
  const pct = rate * 100;
  const rounded = Math.round(pct * 100) / 100;
  return `${rounded}%`;
}
