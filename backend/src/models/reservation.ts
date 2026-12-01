import { query } from '../db/postgres-client';

/**
 * Ítems que se pueden reservar/comprar con el checkout unificado.
 *
 * - `event`: un lugar en un evento del calendario.
 * - `service`: un turno de un servicio (la fecha la elige el comprador).
 * - `product`: una cantidad de unidades de un producto.
 * - `lodging`: una estadía (la cantidad son las noches).
 */
export const RESERVATION_ITEM_TYPES = ['event', 'service', 'product', 'lodging'] as const;

export type ReservationItemType = (typeof RESERVATION_ITEM_TYPES)[number];

export interface Reservation {
    id?: number;
    eventId?: number | null;
    serviceId?: string | null;
    productId?: number | null;
    lodgingId?: number | null;
    /** Snapshot genérico del ítem (ver migración `migrate:unified-checkout`). */
    itemType?: ReservationItemType | string | null;
    itemTitle?: string | null;
    itemDate?: string | null;
    itemEndDate?: string | null;
    itemTime?: string | null;
    itemLocation?: string | null;
    unitPrice?: number | null;
    userId: number;
    providerId: number;
    status: string;
    numberOfSpots: number;
    totalPrice: number;
    paymentStatus: string;
    paymentMethod?: string;
    notes?: string;
    attended?: boolean;
    created_at?: string;
    updated_at?: string;
}

/**
 * Estados posibles de una reserva.
 *
 * El flujo (ver docs/superpowers/specs/2026-11-30-reservas-pending-aprobacion-pago-design.md):
 *
 *   pending  → approved  → confirmed      (pagada, o gratis aprobada)
 *   pending  → rejected                    (el proveedor la rechaza)
 *   pending  → cancelled                   (el cliente se baja)
 *   approved → cancelled                   (el cliente se baja antes de pagar)
 *   confirmed→ cancelled                   (se libera el cupo)
 */
export const RESERVATION_STATUSES = [
    'pending',
    'approved',
    'confirmed',
    'rejected',
    'cancelled',
] as const;

export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/**
 * Transiciones permitidas. Cualquier otra se rechaza.
 * Evita que un endpoint genérico deje reservas en estados incoherentes.
 */
export const RESERVATION_TRANSITIONS: Record<string, string[]> = {
    pending: ['approved', 'rejected', 'cancelled'],
    approved: ['confirmed', 'cancelled', 'rejected'],
    confirmed: ['cancelled'],
    rejected: [],
    cancelled: [],
};

export function canTransition(from: string, to: string): boolean {
    return (RESERVATION_TRANSITIONS[from] || []).includes(to);
}

/** Estados que ocupan cupo (contados contra `max_participants`). */
export const SPOT_HOLDING_STATUSES = ['pending', 'approved', 'confirmed'];

export async function createReservation(reservation: Reservation) {
    const res = await query(
        `INSERT INTO reservations (
      event_id, service_id, product_id, lodging_id, user_id, provider_id, status, 
      number_of_spots, total_price, unit_price, payment_status, payment_method, notes, attended,
      item_type, item_title, item_date, item_end_date, item_time, item_location,
      created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, NOW(), NOW()) RETURNING id`,
        [
            reservation.eventId || null,
            reservation.serviceId || null,
            reservation.productId || null,
            reservation.lodgingId || null,
            reservation.userId,
            reservation.providerId,
            reservation.status || 'pending',
            reservation.numberOfSpots || 1,
            reservation.totalPrice,
            reservation.unitPrice ?? reservation.totalPrice,
            reservation.paymentStatus || 'pending',
            reservation.paymentMethod || null,
            reservation.notes || null,
            reservation.attended || false,
            reservation.itemType || null,
            reservation.itemTitle || null,
            reservation.itemDate || null,
            reservation.itemEndDate || null,
            reservation.itemTime || null,
            reservation.itemLocation || null
        ]
    );
    return { lastID: res[0]?.id ?? null };
}

export async function updateAttendance(id: number, attended: boolean) {
    await query(
        `UPDATE reservations SET attended = $1, updated_at = NOW() WHERE id = $2`,
        [attended, id]
    );
}

/**
 * Guarda el link de checkout de MercadoPago de la reserva.
 * Evita generar preferencias duplicadas si el proveedor o el cliente
 * vuelven a pedir el link de pago.
 */
export async function updateReservationCheckout(id: number, checkoutUrl: string) {
    await query(
        `UPDATE reservations SET checkout_url = $1, updated_at = NOW() WHERE id = $2`,
        [checkoutUrl, id]
    );
}

export async function updateReservationStatus(id: number, status: string, paymentStatus?: string) {
    if (paymentStatus) {
        await query(
            `UPDATE reservations SET status = $1, payment_status = $2, updated_at = NOW() WHERE id = $3`,
            [status, paymentStatus, id]
        );
    } else {
        await query(
            `UPDATE reservations SET status = $1, updated_at = NOW() WHERE id = $2`,
            [status, id]
        );
    }
}

/**
 * Columnas + JOINs comunes de las consultas de reservas.
 *
 * `item_*` es el snapshot genérico del ítem (evento, servicio, producto o
 * alojamiento). Se resuelve con `COALESCE(snapshot, JOIN)` para que las
 * reservas viejas (creadas antes del checkout unificado, sin snapshot)
 * sigan mostrando título, fecha y lugar.
 *
 * Ojo con `service_id`: la columna es TEXT y `services.id` es INTEGER, así
 * que el cast es defensivo (un id no numérico no rompe la consulta).
 */
const RESERVATION_SELECT = `
    r.id, r.event_id, r.service_id, r.product_id, r.lodging_id,
    r.user_id, r.provider_id, r.status, r.number_of_spots, r.total_price,
    r.payment_status, r.payment_method, r.notes, r.attended,
    r.checkout_url, r.created_at, r.updated_at,
    COALESCE(r.item_type, CASE
        WHEN r.event_id IS NOT NULL THEN 'event'
        WHEN r.service_id IS NOT NULL THEN 'service'
        WHEN r.product_id IS NOT NULL THEN 'product'
        WHEN r.lodging_id IS NOT NULL THEN 'lodging'
        ELSE 'reservation'
    END) AS item_type,
    COALESCE(r.item_title, e.title, sv.title, pr.title, lg.title) AS item_title,
    COALESCE(r.item_date::text, e.date) AS item_date,
    r.item_end_date::text AS item_end_date,
    COALESCE(r.item_time, e.start_time) AS item_time,
    COALESCE(r.item_location, e.location, lg.location) AS item_location,
    COALESCE(r.unit_price, r.total_price / NULLIF(r.number_of_spots, 0), e.price) AS unit_price,
    e.title as event_title, e.date as event_date, e.start_time as event_start_time,
    e.location as event_location, e.price as event_price,
    e.meeting_point as event_meeting_point, e.latitude as event_latitude,
    e.longitude as event_longitude, e.include_location_in_email as event_include_location_in_email
`;

const RESERVATION_JOINS = `
    FROM reservations r
    LEFT JOIN events e ON r.event_id = e.id
    LEFT JOIN services sv ON sv.id = CASE WHEN r.service_id ~ '^[0-9]+$' THEN r.service_id::int ELSE NULL END
    LEFT JOIN products pr ON pr.id = r.product_id
    LEFT JOIN lodging lg ON lg.id = r.lodging_id
`;

export async function getReservationsByUserId(userId: number) {
    const rows = await query(
        `SELECT ${RESERVATION_SELECT},
            u.name as provider_name, u.email as provider_email
     ${RESERVATION_JOINS}
     LEFT JOIN users u ON r.provider_id = u.id
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
        [userId]
    );
    return rows || [];
}

export async function getReservationsByProviderId(providerId: number) {
    const rows = await query(
        `SELECT ${RESERVATION_SELECT},
            u.name as user_name, u.email as user_email
     ${RESERVATION_JOINS}
     LEFT JOIN users u ON r.user_id = u.id
     WHERE r.provider_id = $1
     ORDER BY
        CASE r.status
            WHEN 'pending' THEN 0
            WHEN 'approved' THEN 1
            WHEN 'confirmed' THEN 2
            ELSE 3
        END,
        r.created_at DESC`,
        [providerId]
    );
    return rows || [];
}

export async function getReservationById(id: number) {
    const rows = await query(
        `SELECT ${RESERVATION_SELECT},
            e.provider_id as event_provider_id,
            u.name as user_name, u.email as user_email,
            p.name as provider_name, p.email as provider_email
     ${RESERVATION_JOINS}
     LEFT JOIN users u ON r.user_id = u.id
     LEFT JOIN users p ON r.provider_id = p.id
     WHERE r.id = $1 LIMIT 1`,
        [id]
    );
    return rows[0] || null;
}

/**
 * Lugares ya reservados (ocupados o retenidos) para un evento.
 *
 * Es el guard de double-booking: cuenta las reservas en estado
 * pending/approved/confirmed contra `max_participants`.
 */
export async function countHeldSpots(eventId: number): Promise<number> {
    const rows = await query(
        `SELECT COALESCE(SUM(number_of_spots), 0) AS held
     FROM reservations
     WHERE event_id = $1 AND status = ANY($2::text[])`,
        [eventId, SPOT_HOLDING_STATUSES]
    );
    return Number(rows[0]?.held || 0);
}

/**
 * Suma o resta lugares ocupados en el evento.
 * Se usa al confirmar (suma) y al cancelar una reserva confirmada (resta).
 */
export async function adjustEventParticipants(eventId: number, delta: number) {
    await query(
        `UPDATE events
        SET current_participants = GREATEST(0, COALESCE(current_participants, 0) + $1),
            updated_at = NOW()
      WHERE id = $2`,
        [delta, eventId]
    );
}

/**
 * Descuenta el stock de un producto reservado.
 *
 * Sólo descuenta si hay stock contado (`stock_count > 0`): los productos
 * cargados sin control de stock (`stock_count = 0` con `in_stock = true`)
 * se tratan como stock no finito y no se tocan.
 */
export async function decrementProductStock(productId: number, quantity: number) {
    const rows = await query(
        `UPDATE products
            SET stock_count = GREATEST(0, COALESCE(stock_count, 0) - $1),
                updated_at = NOW()
          WHERE id = $2 AND COALESCE(stock_count, 0) > 0
        RETURNING stock_count`,
        [quantity, productId]
    );
    return rows?.[0]?.stock_count ?? null;
}

/**
 * Elimina una reserva.
 * Solo se usa para solicitudes que todavía no se cobraron: las confirmadas
 * se cancelan (para liberar el cupo y dejar registro del cobro).
 */
export async function deleteReservation(id: number) {
    await query(`DELETE FROM reservations WHERE id = $1`, [id]);
}

/** Resumen para las tabs del panel de reservas del proveedor. */
export async function countReservationsByStatus(providerId: number) {
    const rows = await query(
        `SELECT status, COUNT(*)::int AS count
     FROM reservations
     WHERE provider_id = $1
     GROUP BY status`,
        [providerId]
    );
    const summary: Record<string, number> = {
        pending: 0,
        approved: 0,
        confirmed: 0,
        rejected: 0,
        cancelled: 0,
    };
    for (const row of rows || []) {
        summary[row.status] = Number(row.count || 0);
    }
    return summary;
}
