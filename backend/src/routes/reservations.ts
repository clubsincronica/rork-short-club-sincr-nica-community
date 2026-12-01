import express, { Router } from 'express';
import * as ReservationModel from '../models/reservation';
import { authenticateJWT } from '../middleware/security';
import { validateCreateReservation, handleValidationErrors } from '../middleware/validation';
import { query } from '../db/postgres-client';
import { createReservationCheckout, CheckoutError } from '../services/mercadopago';
import {
    sendReservationEmail,
    sendNewReservationToProvider,
} from '../services/email';

const router = Router();

/** URL pública de la app web (para los links de los emails). */
function appUrl(path = ''): string {
    const base =
        process.env.APP_WEB_URL || 'https://clubsincronica-beta-testing.expo.app';
    return `${base.replace(/\/$/, '')}${path}`;
}

/**
 * Etiquetas del checkout unificado por tipo de ítem.
 * Se usan en los emails y en las notificaciones ("3 noches", "2 unidades"...).
 */
const ITEM_LABELS: Record<
    string,
    { itemLabel: string; quantityLabel: string; quantityLabelSingular: string }
> = {
    event: { itemLabel: 'Evento', quantityLabel: 'lugares', quantityLabelSingular: 'lugar' },
    service: { itemLabel: 'Servicio', quantityLabel: 'turnos', quantityLabelSingular: 'turno' },
    product: { itemLabel: 'Producto', quantityLabel: 'unidades', quantityLabelSingular: 'unidad' },
    lodging: { itemLabel: 'Alojamiento', quantityLabel: 'noches', quantityLabelSingular: 'noche' },
    reservation: { itemLabel: 'Reserva', quantityLabel: 'lugares', quantityLabelSingular: 'lugar' },
};

function labelsFor(itemType: string | null | undefined) {
    return ITEM_LABELS[itemType || 'reservation'] || ITEM_LABELS.reservation;
}

/**
 * Datos genéricos del ítem de una reserva.
 *
 * Las reservas viejas (sin snapshot `item_*`) caen a los campos del evento,
 * así que el email y la app nunca quedan con el título vacío.
 */
function itemFields(reservation: any) {
    const type = reservation?.item_type || (reservation?.event_id ? 'event' : 'reservation');
    return {
        title: reservation?.item_title || reservation?.event_title || 'Reserva',
        date: reservation?.item_date || reservation?.event_date || '',
        time: reservation?.item_time || reservation?.event_start_time || '',
        location: reservation?.item_location || reservation?.event_location || '',
        ...labelsFor(type),
    };
}

/** Noches entre dos fechas `YYYY-MM-DD` (a midnight, sin zona horaria). */
function nightsBetween(checkIn: string, checkOut: string): number {
    const start = new Date(`${checkIn}T00:00:00Z`).getTime();
    const end = new Date(`${checkOut}T00:00:00Z`).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return NaN;
    return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

/**
 * Datos del email de reserva a partir de una fila de `reservations`.
 *
 * Usa los campos genéricos del ítem (`item_*`) con fallback a los del evento,
 * para que el correo diga "Reserva confirmada · Lámpara Industrial" y no
 * "Reserva confirmada · Evento".
 */
function emailPayload(reservation: any) {
    const item = itemFields(reservation);
    return {
        guestName: reservation.user_name || 'Alguien',
        guestEmail: reservation.user_email || '',
        eventTitle: item.title,
        eventDate: item.date,
        eventTime: item.time,
        eventLocation: item.location,
        ...meetingPointForEmail(reservation),
        providerName: reservation.provider_name || 'Club Sincrónica',
        numberOfSpots: Number(reservation.number_of_spots) || 1,
        totalPrice: Number(reservation.total_price) || 0,
        itemLabel: item.itemLabel,
        quantityLabel: item.quantityLabel,
        quantityLabelSingular: item.quantityLabelSingular,
    };
}

/**
 * Campos del punto de encuentro para `sendReservationEmail`.
 *
 * Sale del JOIN de reservas (`event_meeting_point`, `event_latitude`,
 * `event_longitude`, `event_include_location_in_email`); el email decide
 * qué mostrar según `includeLocationInEmail`.
 *
 * Sólo aplica a eventos: los servicios, productos y alojamientos no tienen
 * punto de encuentro, pero sí muestran su ubicación (no hay una decisión de
 * privacidad que los aplique).
 */
function meetingPointForEmail(reservation: any) {
    if (!reservation?.event_id) {
        return {
            meetingPoint: undefined,
            latitude: null,
            longitude: null,
            includeLocationInEmail: true,
        };
    }
    return {
        meetingPoint: reservation.event_meeting_point || undefined,
        latitude: reservation.event_latitude ?? null,
        longitude: reservation.event_longitude ?? null,
        includeLocationInEmail: reservation.event_include_location_in_email !== false,
    };
}

/** Notificación in-app (best effort: si falla, la reserva sigue siendo válida). */
async function notifyUser(userId: number, title: string, message: string, type: string) {
    try {
        await query(
            `INSERT INTO notifications (user_id, title, message, type) VALUES ($1, $2, $3, $4)`,
            [userId, title, message, type]
        );
    } catch (err: any) {
        console.error('[reservations] no se pudo crear la notificación:', err?.message);
    }
}

// Get reservations for current user
router.get('/user/:userId', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        // Users can only fetch their own reservations
        if (req.user.userId !== parseInt(req.params.userId)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const reservations = await ReservationModel.getReservationsByUserId(parseInt(req.params.userId));
        res.json(reservations);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Get reservations for provider
router.get('/provider/:userId', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        // Providers can only fetch their own reservations
        if (req.user.userId !== parseInt(req.params.userId)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const providerId = parseInt(req.params.userId);
        const [reservations, summary] = await Promise.all([
            ReservationModel.getReservationsByProviderId(providerId),
            ReservationModel.countReservationsByStatus(providerId),
        ]);
        res.json({ reservations, summary });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * Ítem del checkout unificado, ya resuelto contra la base.
 *
 * El precio y el proveedor SIEMPRE salen de la base: el cliente no puede
 * mandarlos (si los manda, se validan contra el dueño real del ítem).
 */
type CheckoutItem = {
    itemType: 'event' | 'service' | 'product' | 'lodging';
    itemId: number;
    providerId: number;
    unitPrice: number;
    title: string;
    date: string | null;
    endDate: string | null;
    time: string | null;
    location: string | null;
    quantity: number;
};

// Create reservation (checkout unificado: evento, servicio, producto o alojamiento)
router.post('/', authenticateJWT, validateCreateReservation, handleValidationErrors, async (req: any, res: express.Response) => {
    try {
        const {
            eventId,
            serviceId,
            productId,
            lodgingId,
            providerId: requestedProviderId,
            numberOfSpots,
            quantity,
            paymentMethod,
            notes,
            scheduledDate,
            scheduledTime,
            checkIn,
            checkOut,
            guests,
        } = req.body;

        const requestedQty = Number(quantity ?? numberOfSpots ?? 1) || 1;

        let item: CheckoutItem | null = null;
        let event: any = null;

        // ── Evento ────────────────────────────────────────────────────────
        if (eventId) {
            const eventRows: any[] = await query(
                `SELECT id, provider_id, title, date, start_time, location, price,
                        max_participants, current_participants
                 FROM events WHERE id = $1 LIMIT 1`,
                [eventId]
            );
            event = eventRows[0] || null;
            if (!event) {
                return res.status(404).json({ error: 'El evento ya no está disponible.' });
            }

            item = {
                itemType: 'event',
                itemId: Number(event.id),
                providerId: Number(event.provider_id),
                unitPrice: Number(event.price) || 0,
                title: event.title,
                date: event.date,
                endDate: null,
                time: event.start_time,
                location: event.location,
                quantity: requestedQty,
            };

            // Guard de cupos (double-booking): contamos las reservas reales
            // que retienen lugar, no un contador desincronizado.
            const held = await ReservationModel.countHeldSpots(Number(eventId));
            const max = Number(event.max_participants) || 0;
            if (max > 0 && held + item.quantity > max) {
                return res.status(409).json({
                    error: 'not_enough_spots',
                    message: `Solo quedan ${Math.max(0, max - held)} lugares disponibles.`,
                });
            }
        }
        // ── Servicio ──────────────────────────────────────────────────────
        else if (serviceId) {
            const serviceRows: any[] = await query(
                `SELECT id, provider_id, title, price, location, status
                 FROM services WHERE id = $1 LIMIT 1`,
                [serviceId]
            );
            const service = serviceRows[0];
            if (!service) {
                return res.status(404).json({ error: 'El servicio ya no está disponible.' });
            }
            if (service.status && service.status !== 'active') {
                return res.status(404).json({ error: 'El servicio ya no está disponible.' });
            }
            if (!scheduledDate) {
                return res.status(400).json({
                    error: 'missing_date',
                    message: 'Elegí la fecha del turno que querés reservar.',
                });
            }

            item = {
                itemType: 'service',
                itemId: Number(service.id),
                providerId: Number(service.provider_id),
                unitPrice: Number(service.price) || 0,
                title: service.title,
                date: scheduledDate,
                endDate: null,
                time: scheduledTime || null,
                location: service.location || null,
                quantity: requestedQty,
            };
        }
        // ── Producto ──────────────────────────────────────────────────────
        else if (productId) {
            const productRows: any[] = await query(
                `SELECT id, provider_id, title, price, in_stock, stock_count
                 FROM products WHERE id = $1 LIMIT 1`,
                [productId]
            );
            const product = productRows[0];
            if (!product) {
                return res.status(404).json({ error: 'El producto ya no está disponible.' });
            }

            const inStock = product.in_stock !== false;
            const stock = Number(product.stock_count ?? 0) || 0;
            if (!inStock) {
                return res.status(409).json({
                    error: 'out_of_stock',
                    message: 'El producto no tiene stock disponible.',
                });
            }
            // `stock_count = 0` con `in_stock = true` = producto sin control de
            // stock (datos históricos): se permite comprar.
            if (stock > 0 && stock < requestedQty) {
                return res.status(409).json({
                    error: 'not_enough_stock',
                    message: `Quedan ${stock} unidades disponibles.`,
                });
            }

            item = {
                itemType: 'product',
                itemId: Number(product.id),
                providerId: Number(product.provider_id),
                unitPrice: Number(product.price) || 0,
                title: product.title,
                date: null,
                endDate: null,
                time: null,
                location: null,
                quantity: requestedQty,
            };
        }
        // ── Alojamiento ───────────────────────────────────────────────────
        else if (lodgingId) {
            const lodgingRows: any[] = await query(
                `SELECT id, host_id, title, price_per_night, location, max_guests, status
                 FROM lodging WHERE id = $1 LIMIT 1`,
                [lodgingId]
            );
            const lodging = lodgingRows[0];
            if (!lodging) {
                return res.status(404).json({ error: 'El alojamiento ya no está disponible.' });
            }
            if (lodging.status && lodging.status !== 'active') {
                return res.status(404).json({ error: 'El alojamiento ya no está disponible.' });
            }
            if (!checkIn || !checkOut) {
                return res.status(400).json({
                    error: 'missing_dates',
                    message: 'Elegí las fechas de check-in y check-out.',
                });
            }

            // Las noches se calculan desde las fechas: el cliente no las manda.
            const nights = nightsBetween(checkIn, checkOut);
            if (!Number.isFinite(nights) || nights <= 0) {
                return res.status(400).json({
                    error: 'invalid_dates',
                    message: 'El check-out tiene que ser posterior al check-in.',
                });
            }

            const guestCount = Number(guests ?? 1) || 1;
            const maxGuests = Number(lodging.max_guests ?? 0) || 0;
            if (maxGuests > 0 && guestCount > maxGuests) {
                return res.status(400).json({
                    error: 'too_many_guests',
                    message: `El alojamiento recibe hasta ${maxGuests} huéspedes.`,
                });
            }

            item = {
                itemType: 'lodging',
                itemId: Number(lodging.id),
                providerId: Number(lodging.host_id),
                unitPrice: Number(lodging.price_per_night) || 0,
                title: lodging.title,
                date: checkIn,
                endDate: checkOut,
                time: null,
                location: lodging.location || null,
                quantity: nights,
            };
        } else {
            return res.status(400).json({
                error: 'missing_item',
                message: 'Indicá qué querés reservar: evento, servicio, producto o alojamiento.',
            });
        }

        // El proveedor de la reserva DEBE ser el dueño del ítem.
        if (requestedProviderId && Number(requestedProviderId) !== item.providerId) {
            return res.status(403).json({ error: 'Forbidden: providerId does not match the item owner' });
        }

        const totalPrice = item.unitPrice * item.quantity;

        // ── Toda reserva nace PENDING ────────────────────────────────────
        // El proveedor la aprueba; recién ahí se cobra (o se confirma si es gratis).
        const result = await ReservationModel.createReservation({
            eventId: item.itemType === 'event' ? item.itemId : null,
            serviceId: item.itemType === 'service' ? String(item.itemId) : null,
            productId: item.itemType === 'product' ? item.itemId : null,
            lodgingId: item.itemType === 'lodging' ? item.itemId : null,
            itemType: item.itemType,
            itemTitle: item.title,
            itemDate: item.date,
            itemEndDate: item.endDate,
            itemTime: item.time,
            itemLocation: item.location,
            unitPrice: item.unitPrice,
            providerId: item.providerId,
            numberOfSpots: item.quantity,
            paymentMethod,
            notes,
            totalPrice,
            userId: req.user.userId,
            status: 'pending',
            paymentStatus: 'pending'
        });

        // Aviso al organizador: tiene una reserva por aprobar.
        try {
            const providerRows: any[] = await query(
                `SELECT name, email FROM users WHERE id = $1 LIMIT 1`,
                [item.providerId]
            );
            const provider = providerRows[0];
            const buyerRows: any[] = await query(
                `SELECT name, email FROM users WHERE id = $1 LIMIT 1`,
                [req.user.userId]
            );
            const buyer = buyerRows[0];
            const labels = labelsFor(item.itemType);

            if (provider?.email) {
                await sendNewReservationToProvider({
                    providerEmail: provider.email,
                    providerName: provider.name || 'Organizador',
                    guestName: buyer?.name || 'Alguien',
                    guestEmail: buyer?.email || '',
                    eventTitle: item.title,
                    eventDate: item.date || '',
                    eventTime: item.time || '',
                    numberOfSpots: item.quantity,
                    totalPrice,
                    appUrl: appUrl('/services'),
                    quantityLabel: labels.quantityLabel,
                    quantityLabelSingular: labels.quantityLabelSingular,
                });
            }

            await notifyUser(
                item.providerId,
                'Nueva reserva por aprobar',
                `${buyer?.name || 'Alguien'} reservó ${item.quantity} ${labels.quantityLabel} de "${item.title}".`,
                'reservation'
            );
            await notifyUser(
                req.user.userId,
                'Reserva solicitada',
                `Tu solicitud para "${item.title}" quedó pendiente de aprobación.`,
                'reservation'
            );
        } catch (err: any) {
            console.error('[reservations] error avisando al proveedor:', err?.message);
        }

        res.status(201).json({
            id: result.lastID,
            message: 'Reservation created',
            status: 'pending',
            paymentStatus: 'pending',
            totalPrice,
            itemType: item.itemType,
            itemTitle: item.title,
            unitPrice: item.unitPrice,
            quantity: item.quantity,
        });
    } catch (error: any) {
        console.error('[reservations] error creando la reserva:', error);
        res.status(500).json({ error: error.message });
    }
});

/**
 * Update reservation status.
 *
 * Transiciones (ver models/reservation.ts):
 *  - el PROVEEDOR (dueño del evento) puede: pending → approved | rejected,
 *    approved → confirmed | rejected, confirmed → cancelled.
 *  - el CLIENTE solo puede cancelar la suya.
 */
router.put('/:id/status', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);
        const { status, paymentStatus } = req.body;

        if (!ReservationModel.RESERVATION_STATUSES.includes(status)) {
            return res.status(400).json({
                error: `Invalid status. Allowed: ${ReservationModel.RESERVATION_STATUSES.join(', ')}`,
            });
        }

        // IDOR Check
        const reservation = await ReservationModel.getReservationById(id);
        if (!reservation) return res.status(404).json({ error: 'Reservation not found' });

        const isProvider = reservation.provider_id === req.user.userId;
        const isOwner = reservation.user_id === req.user.userId;
        const isAdmin = req.user.role === 'admin' || req.user.role === 'superuser';

        if (!isProvider && !isOwner && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden: You do not own this reservation' });
        }

        // Transición válida según el estado actual.
        if (!ReservationModel.canTransition(reservation.status, status)) {
            return res.status(409).json({
                error: `Cannot move a reservation from "${reservation.status}" to "${status}".`,
            });
        }

        // Un usuario (no proveedor) solo puede cancelar su propia reserva.
        if (!isProvider && !isAdmin && status !== 'cancelled') {
            return res.status(403).json({ error: 'Forbidden: users can only cancel their own reservations' });
        }

        const wasConfirmed = reservation.status === 'confirmed';
        const eventId = reservation.event_id ? Number(reservation.event_id) : null;

        // ── Aprobar ───────────────────────────────────────────────────────
        if (status === 'approved') {
            // Un ítem sin costo se confirma directo (no hay nada que cobrar).
            const price = Number(reservation.total_price) || 0;
            if (price <= 0) {
                await ReservationModel.updateReservationStatus(id, 'confirmed', 'free');
                if (eventId) {
                    await ReservationModel.adjustEventParticipants(eventId, Number(reservation.number_of_spots) || 1);
                }
                await notifyUser(
                    reservation.user_id,
                    'Reserva confirmada',
                    `Tu reserva para "${itemFields(reservation).title}" fue confirmada.`,
                    'reservation'
                );
                await sendReservationEmail({
                    ...emailPayload(reservation),
                    status: 'confirmed',
                    appUrl: appUrl('/calendar'),
                });
                return res.json({
                    message: 'Reservation confirmed (free event)',
                    status: 'confirmed',
                    paymentStatus: 'free',
                });
            }
            // Con precio: queda aprobada y esperando el pago.
            await ReservationModel.updateReservationStatus(id, 'approved', 'pending');

            // Generamos el link de pago de MercadoPago con el token del
            // proveedor (el dinero entra a la cuenta del organizador y la
            // comisión de la plataforma se separa con marketplace_fee).
            // Si el proveedor todavía no vinculó MP, la reserva igual queda
            // aprobada y el link se puede generar después.
            let checkoutUrl: string | null = reservation.checkout_url || null;
            let warning: string | undefined;

            if (!checkoutUrl) {
                try {
                    const checkout = await createReservationCheckout({
                        reservationId: id,
                        providerId: reservation.provider_id,
                        buyerId: reservation.user_id,
                        amount: Number(reservation.total_price) || 0,
                        title: itemFields(reservation).title || `Reserva #${id}`,
                        payerEmail: reservation.user_email,
                        payerName: reservation.user_name,
                        backUrls: {
                            success: appUrl('/calendar'),
                            failure: appUrl('/calendar'),
                            pending: appUrl('/calendar'),
                        },
                    });
                    checkoutUrl = checkout.initPoint || null;
                    if (checkoutUrl) {
                        await ReservationModel.updateReservationCheckout(id, checkoutUrl);
                    }
                } catch (err: any) {
                    if (err instanceof CheckoutError) {
                        warning = err.message;
                    } else {
                        console.error('[reservations] error generando el checkout:', err);
                        warning = 'No se pudo generar el link de pago. Reintentá en un momento.';
                    }
                }
            }

            await notifyUser(
                reservation.user_id,
                'Reserva aprobada',
                checkoutUrl
                    ? `Tu reserva para "${itemFields(reservation).title}" fue aprobada. Te enviamos el link de pago por email.`
                    : `Tu reserva para "${itemFields(reservation).title}" fue aprobada. Te avisamos cuando esté listo el link de pago.`,
                'reservation'
            );

            // Al guest le llega el email con el link para formalizar el pago.
            if (checkoutUrl) {
                await sendReservationEmail({
                    ...emailPayload(reservation),
                    status: 'approved',
                    checkoutUrl,
                    appUrl: appUrl('/calendar'),
                });
            }

            return res.json({
                message: 'Reservation approved',
                status: 'approved',
                paymentStatus: 'pending',
                checkout_url: checkoutUrl,
                ...(warning ? { warning } : {}),
            });
        }

        // ── Rechazar ──────────────────────────────────────────────────────
        if (status === 'rejected') {
            await ReservationModel.updateReservationStatus(id, 'rejected', 'rejected');
            if (wasConfirmed && eventId) {
                await ReservationModel.adjustEventParticipants(eventId, -(Number(reservation.number_of_spots) || 1));
            }
            await notifyUser(
                reservation.user_id,
                'Reserva rechazada',
                `La reserva para "${itemFields(reservation).title}" no pudo confirmarse.`,
                'reservation'
            );
            await sendReservationEmail({
                ...emailPayload(reservation),
                status: 'rejected',
            });
            return res.json({ message: 'Reservation rejected', status: 'rejected' });
        }

        // ── Cancelar ──────────────────────────────────────────────────────
        // Libera el cupo si estaba confirmada.
        await ReservationModel.updateReservationStatus(
            id,
            'cancelled',
            wasConfirmed ? 'refunded' : 'cancelled'
        );
        if (wasConfirmed && eventId) {
            await ReservationModel.adjustEventParticipants(eventId, -(Number(reservation.number_of_spots) || 1));
        }
        await notifyUser(
            reservation.user_id,
            'Reserva cancelada',
            `La reserva para "${itemFields(reservation).title}" fue cancelada.`,
            'reservation'
        );
        await sendReservationEmail({
            ...emailPayload(reservation),
            status: 'cancelled',
        });

        res.json({ message: 'Reservation status updated', status: 'cancelled' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * Genera el checkout de MercadoPago para una reserva aprobada.
 *
 * POST /api/reservations/:id/checkout/mercadopago
 * body: { back_urls?: { success, failure, pending }, payer?: { email, name } }
 */
router.post('/:id/checkout/mercadopago', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);
        const reservation = await ReservationModel.getReservationById(id);
        if (!reservation) return res.status(404).json({ error: 'Reservation not found' });

        const isBuyer = reservation.user_id === req.user.userId;
        const isProvider = reservation.provider_id === req.user.userId;
        const isAdmin = req.user.role === 'admin' || req.user.role === 'superuser';
        if (!isBuyer && !isProvider && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        if (reservation.status !== 'approved' && reservation.status !== 'pending') {
            return res.status(409).json({
                error: `Cannot create a checkout for a reservation in status "${reservation.status}".`,
            });
        }

        const amount = Number(reservation.total_price) || 0;
        if (amount <= 0) {
            return res.status(400).json({ error: 'This reservation has no amount to charge.' });
        }

        // La reserva queda esperando el pago.
        if (reservation.status === 'pending') {
            await ReservationModel.updateReservationStatus(id, 'approved', 'pending');
        }

        // Si ya hay una preferencia viva, la reutilizamos: no queremos que
        // elguesta pueda pagar dos veces por la misma reserva.
        // Pero sí le reenviamos el link por email: el guest puede haberlo
        // perdido, o el mail puede haber fallado cuando se generó.
        if (reservation.checkout_url) {
            const emailed = await sendReservationEmail({
                ...emailPayload(reservation),
                totalPrice: amount,
                status: 'approved',
                checkoutUrl: reservation.checkout_url,
                appUrl: appUrl('/calendar'),
            });
            return res.json({
                init_point: reservation.checkout_url,
                sandbox_init_point: null,
                preference_id: null,
                checkout_url: reservation.checkout_url,
                reused: true,
                emailed,
            });
        }

        const result = await createReservationCheckout({
            reservationId: id,
            providerId: reservation.provider_id,
            buyerId: reservation.user_id,
            amount,
            title: itemFields(reservation).title || `Reserva #${id}`,
            payerEmail: req.body?.payer?.email || reservation.user_email,
            payerName: req.body?.payer?.name || reservation.user_name,
            backUrls: req.body?.back_urls || {
                success: appUrl('/calendar'),
                failure: appUrl('/calendar'),
                pending: appUrl('/calendar'),
            },
        });

        await ReservationModel.updateReservationCheckout(id, result.initPoint);

        // Si el link se generó desde el botón "Cobrar", el guest todavía
        // no tiene el email: se lo mandamos ahora.
        await sendReservationEmail({
            ...emailPayload(reservation),
            totalPrice: amount,
            status: 'approved',
            checkoutUrl: result.initPoint,
            appUrl: appUrl('/calendar'),
        });

        res.json({
            init_point: result.initPoint,
            sandbox_init_point: result.sandboxInitPoint,
            preference_id: result.preferenceId,
            app_fee: result.appFeeAmount,
            provider_amount: result.providerAmount,
            checkout_url: result.initPoint,
        });
    } catch (error: any) {
        if (error instanceof CheckoutError) {
            return res.status(error.status).json({ error: error.code, message: error.message });
        }
        console.error('[reservations] checkout error:', error);
        res.status(500).json({ error: 'Payment processing error' });
    }
});

/**
 * Confirma manualmente una reserva ya pagada.
 * Útil cuando el webhook de MercadoPago no llegó (pago por otro medio).
 */
router.post('/:id/confirm', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);
        const reservation = await ReservationModel.getReservationById(id);
        if (!reservation) return res.status(404).json({ error: 'Reservation not found' });

        const isProvider = reservation.provider_id === req.user.userId;
        const isAdmin = req.user.role === 'admin' || req.user.role === 'superuser';
        if (!isProvider && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        if (reservation.status === 'confirmed') {
            return res.json({ message: 'Reservation already confirmed', status: 'confirmed' });
        }
        if (!ReservationModel.canTransition(reservation.status, 'confirmed')) {
            return res.status(409).json({
                error: `Cannot confirm a reservation in status "${reservation.status}".`,
            });
        }

        const amount = Number(reservation.total_price) || 0;
        await ReservationModel.updateReservationStatus(id, 'confirmed', amount > 0 ? 'paid' : 'free');

        const eventId = reservation.event_id ? Number(reservation.event_id) : null;
        if (eventId) {
            await ReservationModel.adjustEventParticipants(eventId, Number(reservation.number_of_spots) || 1);
        }
        // Si es un producto, se descuenta el stock (si hay stock contado).
        if (reservation.product_id) {
            await ReservationModel.decrementProductStock?.(
                Number(reservation.product_id),
                Number(reservation.number_of_spots) || 1
            );
        }

        await notifyUser(
            reservation.user_id,
            'Reserva confirmada',
            `Tu reserva para "${itemFields(reservation).title}" fue confirmada.`,
            'reservation'
        );
        await sendReservationEmail({
            ...emailPayload(reservation),
            totalPrice: amount,
            status: 'confirmed',
            appUrl: appUrl('/calendar'),
        });

        res.json({ message: 'Reservation confirmed', status: 'confirmed' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * Elimina una reserva que todavía no fue cobrada.
 *
 * - el cliente puede borrar su propia solicitud,
 * - el organizador puede borrar una reserva de su evento,
 * - un admin puede borrar cualquiera.
 *
 * Una reserva `confirmed` no se borra: primero hay que cancelarla, para
 * liberar el cupo y conservar el registro del cobro.
 */
router.delete('/:id', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);
        const reservation = await ReservationModel.getReservationById(id);
        if (!reservation) return res.status(404).json({ error: 'Reservation not found' });

        const isOwner = reservation.user_id === req.user.userId;
        const isProvider = reservation.provider_id === req.user.userId;
        const isAdmin = req.user.role === 'admin' || req.user.role === 'superuser';
        if (!isOwner && !isProvider && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        if (reservation.status === 'confirmed') {
            return res.status(409).json({
                error: 'confirmed_reservation',
                message: 'Cancelá la reserva antes de eliminarla: el cupo se libera al cancelar.',
            });
        }

        await ReservationModel.deleteReservation(id);
        res.json({ message: 'Reservation deleted', id });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

// Update attendance status
router.put('/:id/attendance', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);
        const { attended } = req.body;

        // IDOR Check
        const reservation = await ReservationModel.getReservationById(id);
        if (!reservation) return res.status(404).json({ error: 'Reservation not found' });
        if (reservation.provider_id !== req.user.userId && req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: You do not own this reservation' });
        }

        await ReservationModel.updateAttendance(id, attended);
        res.json({ message: 'Attendance updated' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

export default router;
