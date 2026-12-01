/**
 * Envío de correos del Club Sincrónica.
 *
 * Todas las notificaciones transaccionales (reservas, aprobaciones, cobros)
 * salen desde la cuenta institucional del club: `clubsincronica@gmail.com`.
 *
 * La contraseña NUNCA va en el código: se lee de `SMTP_PASS` (en Render es
 * una *contraseña de aplicación* de Google, no la contraseña de la cuenta).
 *
 * Si el SMTP no está configurado, `sendMail` no rompe el flujo: registra el
 * aviso en el log y devuelve `false`. Un correo fallido no puede tumbar una
 * reserva que ya quedó guardada en la base.
 */

import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

import { isGmailApiConfigured, sendViaGmailApi } from './gmail-api';

const FROM =
  process.env.EMAIL_FROM || 'Club Sincrónica <clubsincronica@gmail.com>';

let transporter: Transporter | null = null;
let transporterChecked = false;

/**
 * Si el SMTP no responde (típico: el hosting bloquea los puertos 25/465/587),
 * se pausa un rato para no hacer esperar a cada request el timeout.
 */
const SMTP_COOLDOWN_MS = 10 * 60 * 1000;
let smtpPausedUntil = 0;

/**
 * Por dónde sale el correo ahora mismo: `gmail-api` (HTTPS, el camino que
 * funciona en el hosting), `smtp` o `null` si no hay nada configurado.
 */
export function getEmailTransport(): 'gmail-api' | 'smtp' | null {
  if (isGmailApiConfigured()) return 'gmail-api';
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
  return null;
}

/**
 * Devuelve `true` si hay alguna forma de enviar correo configurada:
 * la Gmail API (HTTPS, funciona en el hosting) o el SMTP de Gmail.
 */
export function isEmailConfigured(): boolean {
  return (
    isGmailApiConfigured() ||
    Boolean(process.env.SMTP_USER && process.env.SMTP_PASS)
  );
}

function getTransporter(): Transporter | null {
  if (Date.now() < smtpPausedUntil) return null;
  if (transporterChecked) return transporter;
  transporterChecked = true;

  if (!isEmailConfigured()) {
    console.warn(
      '[email] SMTP_USER/SMTP_PASS no configurados: los correos no se enviarán.'
    );
    return null;
  }

  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = parseInt(process.env.SMTP_PORT || '587', 10);

  transporter = nodemailer.createTransport({
    host,
    port,
    // Puerto 465 = SSL directo; 587 = STARTTLS.
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    // Timeouts cortos: si el SMTP del datacenter no responde (o el puerto
    // está bloqueado por el hosting), el correo falla rápido y NO bloquea
    // la respuesta de la API durante minutos.
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });

  return transporter;
}

/**
 * Firma al pie de TODOS los correos salientes.
 *
 * La firma visible es la del equipo del club y al pie queda la firma personal
 * de Ozzy, que nunca puede faltar.
 */
const SIGNATURE_TEXT = '\n\n---\nEquipo de Club Sincrónica\nOzzy';

const SIGNATURE_HTML =
  '<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0" />' +
  '<p style="color:#64748b;font-size:13px"><strong>Equipo de Club Sincrónica</strong><br/>Ozzy</p>';

export interface SendMailOptions {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Envía un correo. Nunca lanza: un error de SMTP se loguea y se devuelve
 * como `false` para que el llamador pueda seguir con el flujo de negocio.
 */
export async function sendMail(options: SendMailOptions): Promise<boolean> {
  const text = `${options.text}${SIGNATURE_TEXT}`;
  const html = options.html ? `${options.html}${SIGNATURE_HTML}` : undefined;

  // Camino principal: Gmail API (HTTPS). El SMTP es el plan B porque en el
  // hosting los puertos SMTP están bloqueados y la conexión se cuelga.
  if (isGmailApiConfigured()) {
    const sent = await sendViaGmailApi({
      to: options.to,
      subject: options.subject,
      text,
      html,
    });
    if (sent) return true;
    console.error('[email] Gmail API falló: se intenta el SMTP de respaldo.');
  }

  const client = getTransporter();
  if (!client) {
    if (Date.now() < smtpPausedUntil) {
      console.warn(
        `[email] SMTP en pausa (no responde): To=${options.to} Subject="${options.subject}"`
      );
    } else {
      console.warn(
        `[email] (sin SMTP) To=${options.to} Subject="${options.subject}"\n${options.text}`
      );
    }
    return false;
  }

  try {
    await client.sendMail({
      from: FROM,
      to: options.to,
      subject: options.subject,
      text,
      html,
    });
    console.log(`[email] enviado a ${options.to}: "${options.subject}"`);
    return true;
  } catch (error: any) {
    const code = String(error?.code || '');
    const message = String(error?.message || '');
    if (
      code === 'ETIMEDOUT' ||
      code === 'ECONNECTION' ||
      code === 'ESOCKET' ||
      code === 'ECONNREFUSED' ||
      /timeout|ECONNREFUSED|Connection timeout/i.test(message)
    ) {
      smtpPausedUntil = Date.now() + SMTP_COOLDOWN_MS;
      console.error(
        '[email] el SMTP no responde: se pausa 10 minutos (el hosting puede estar bloqueando el puerto)'
      );
    }
    console.error('[email] error al enviar:', message || error);
    return false;
  }
}

function formatMoney(amount: number, currency = 'ARS'): string {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

export interface ReservationEmailData {
  guestName: string;
  guestEmail: string;
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  eventLocation: string;
  providerName: string;
  numberOfSpots: number;
  totalPrice: number;
  status: 'approved' | 'confirmed' | 'rejected' | 'cancelled';
  checkoutUrl?: string;
  appUrl?: string;
  /** Aclaración textual del punto de encuentro ("frente a la puerta..."). */
  meetingPoint?: string | null;
  /** Coordenadas geocodificadas para el link y el mapa estático. */
  latitude?: number | null;
  longitude?: number | null;
  /** Si es false, NO se filtra la ubicación en el email (decisión por evento). */
  includeLocationInEmail?: boolean;
  /**
   * Checkout unificado: etiqueta del ítem ("Evento", "Servicio", "Producto",
   * "Alojamiento") y de la cantidad ("lugares", "unidades", "noches"...).
   * Por defecto se mantiene el texto de siempre ("Evento" / "lugares").
   */
  itemLabel?: string;
  quantityLabel?: string;
  quantityLabelSingular?: string;
}

/**
 * Email de confirmación de reserva (R5/R8 del spec).
 *
 * - `confirmed` → "tu reserva está confirmada" + detalle + (si hay) link de pago.
 * - `approved`  → "tu reserva fue aprobada, completá el pago" + link de checkout.
 * - `rejected` / `cancelled` → aviso correspondiente.
 */
export async function sendReservationEmail(
  data: ReservationEmailData
): Promise<boolean> {
  const {
    guestName,
    guestEmail,
    eventTitle,
    eventDate,
    eventTime,
    eventLocation,
    providerName,
    numberOfSpots,
    totalPrice,
    status,
    checkoutUrl,
    appUrl,
    meetingPoint,
    latitude,
    longitude,
    includeLocationInEmail = true,
    itemLabel = 'Evento',
    quantityLabel = 'lugares',
    quantityLabelSingular = 'lugar',
  } = data;

  const spotsLabel =
    numberOfSpots === 1 ? `1 ${quantityLabelSingular}` : `${numberOfSpots} ${quantityLabel}`;

  // ── Punto de encuentro / Google Maps ─────────────────────────────────
  // Si el evento apagó la ubicación en el email, no va NI la dirección NI el
  // punto de encuentro NI el link al mapa.
  const lat = Number(latitude);
  const lon = Number(longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);

  const mapUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
    : eventLocation
      ? `https://maps.google.com/?q=${encodeURIComponent(eventLocation)}`
      : '';

  // Imagen estática embebida: requiere GOOGLE_MAPS_API_KEY (la Static Maps
  // API de Google es de pago por vista). Sin key, sólo va el link.
  const staticMapsKey = process.env.GOOGLE_MAPS_API_KEY;
  const staticMapUrl =
    hasCoords && staticMapsKey
      ? `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lon}` +
        `&zoom=15&size=520x220&markers=color:0x0d7d5b%7C${lat},${lon}` +
        `&key=${staticMapsKey}`
      : '';

  const detailLines = [
    `${itemLabel}: ${eventTitle}`,
    `Cuándo: ${eventDate}${eventTime ? ` a las ${eventTime}` : ''}`,
  ];
  if (includeLocationInEmail) {
    detailLines.push(`Dónde: ${eventLocation || 'a confirmar'}`);
    if (meetingPoint) detailLines.push(`Punto de encuentro: ${meetingPoint}`);
  }
  detailLines.push(
    `Organiza: ${providerName}`,
    `${quantityLabel.charAt(0).toUpperCase()}${quantityLabel.slice(1)}: ${spotsLabel}`,
    `Total: ${formatMoney(totalPrice)}`
  );
  const detail = detailLines.join('\n');

  const signatures: Record<string, { subject: string; intro: string; outro: string }> = {
    confirmed: {
      subject: `Reserva confirmada · ${eventTitle}`,
      intro: `¡Hola ${guestName}! Tu reserva está confirmada.`,
      outro:
        'Te esperamos. Si necesitás cambiar algo, respondé este correo y lo vemos.',
    },
    approved: {
      subject: `Reserva aprobada · ${eventTitle}`,
      intro: `¡Hola ${guestName}! Tu reserva fue aprobada por ${providerName}.`,
      outro:
        'Completá el pago con el link de abajo para finalizar la reserva. Te avisamos por email apenas se confirme.',
    },
    rejected: {
      subject: `Reserva no confirmada · ${eventTitle}`,
      intro: `¡Hola ${guestName}! Lamentablemente no pudimos confirmar tu reserva para ${eventTitle}.`,
      outro:
        'Si creés que fue un error, respondé este correo y lo revisamos.',
    },
    cancelled: {
      subject: `Reserva cancelada · ${eventTitle}`,
      intro: `¡Hola ${guestName}! Tu reserva para ${eventTitle} fue cancelada.`,
      outro:
        'Tu lugar quedó liberado. Cuando quieras volver a reservar, escribinos.',
    },
  };

  const copy = signatures[status];
  const paymentBlock =
    status === 'approved' && checkoutUrl
      ? `\n\nPodés completar el pago acá:\n${checkoutUrl}`
      : status === 'confirmed' && appUrl
        ? `\n\nPodés ver tus reservas en la app:\n${appUrl}`
        : '';

  const mapBlockText =
    includeLocationInEmail && mapUrl
      ? `\n\nVer en el mapa:\n${mapUrl}`
      : '';

  const text = `${copy.intro}\n\n${detail}${mapBlockText}${paymentBlock}\n\n${copy.outro}`;

  const mapBlockHtml =
    includeLocationInEmail && mapUrl
      ? `<p style="margin:8px 0">${
          staticMapUrl
            ? `<a href="${mapUrl}"><img src="${staticMapUrl}" alt="Mapa del punto de encuentro" style="max-width:100%;border-radius:8px;border:1px solid #e3e8ee" /></a><br />`
            : ''
        }<a href="${mapUrl}" style="color:#0d7d5b;font-weight:600">Ver en el mapa →</a></p>`
      : '';

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#1c2b39;max-width:520px">
      <p>${copy.intro}</p>
      <table style="border-collapse:collapse;margin:16px 0">
        ${detail
          .split('\n')
          .map(
            (line) =>
              `<tr><td style="padding:4px 12px 4px 0;white-space:nowrap"><strong>${line.split(':')[0]}:</strong></td><td style="padding:4px 0">${line
                .split(':')
                .slice(1)
                .join(':')
                .trim()}</td></tr>`
          )
          .join('')}
      </table>
      ${mapBlockHtml}
      ${
        status === 'approved' && checkoutUrl
          ? `<p><a href="${checkoutUrl}" style="display:inline-block;background:#0d7d5b;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Completar el pago</a></p>`
          : ''
      }
      ${
        status === 'confirmed' && appUrl
          ? `<p><a href="${appUrl}" style="color:#0d7d5b">Ver mis reservas en la app</a></p>`
          : ''
      }
      <p>${copy.outro}</p>
    </div>
  `;

  return sendMail({
    to: guestEmail,
    subject: copy.subject,
    text,
    html,
  });
}

/**
 * Avisa al organizador que tiene una reserva nueva por aprobar.
 */
export async function sendNewReservationToProvider(data: {
  providerEmail: string;
  providerName: string;
  guestName: string;
  guestEmail: string;
  eventTitle: string;
  eventDate: string;
  eventTime: string;
  numberOfSpots: number;
  totalPrice: number;
  appUrl?: string;
  /** Etiqueta de la cantidad ("lugares", "unidades", "noches"...). */
  quantityLabel?: string;
  quantityLabelSingular?: string;
}): Promise<boolean> {
  const {
    providerEmail,
    providerName,
    guestName,
    guestEmail,
    eventTitle,
    eventDate,
    eventTime,
    numberOfSpots,
    totalPrice,
    appUrl,
    quantityLabel = 'lugares',
    quantityLabelSingular = 'lugar',
  } = data;

  const spotsLabel =
    numberOfSpots === 1 ? `1 ${quantityLabelSingular}` : `${numberOfSpots} ${quantityLabel}`;
  const quantityCaption = `${quantityLabel.charAt(0).toUpperCase()}${quantityLabel.slice(1)}`;

  const text = `¡Hola ${providerName}!

Tenés una reserva nueva para "${eventTitle}" (${eventDate}${eventTime ? ` a las ${eventTime}` : ''}).

Reservó: ${guestName} (${guestEmail})
${quantityCaption}: ${spotsLabel}
Total: ${formatMoney(totalPrice)}

La reserva quedó en estado "pendiente": ${
      appUrl
        ? `aprobala o rechazala desde la app (${appUrl}).`
        : 'aprobala o rechazala desde la app.'
    }`;

  return sendMail({
    to: providerEmail,
    subject: `Nueva reserva para aprobar · ${eventTitle}`,
    text,
    html: `
      <div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#1c2b39;max-width:520px">
        <p>¡Hola ${providerName}!</p>
        <p>Tenés una reserva nueva para <strong>${eventTitle}</strong> (${eventDate}${eventTime ? ` a las ${eventTime}` : ''}).</p>
        <ul>
          <li>Reservó: <strong>${guestName}</strong> (${guestEmail})</li>
          <li>${quantityCaption}: ${spotsLabel}</li>
          <li>Total: ${formatMoney(totalPrice)}</li>
        </ul>
        <p>La reserva quedó en estado <strong>pendiente</strong>:${appUrl ? ` <a href="${appUrl}">aprobala o rechazala desde la app</a>.` : ' aprobala o rechazala desde la app.'}</p>
      </div>
    `,
  });
}
