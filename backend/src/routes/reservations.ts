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
 * Campos del punto de encuentro para `sendReservationEmail`.
 *
 * Sale del JOIN de reservas (`event_meeting_point`, `event_latitude`,
 * `event_longitude`, `event_include_location_in_email`); el email decide
 * qué mostrar según `includeLocationInEmail`.
 */
function meetingPointForEmail(reservation: any) {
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

// Create reservation
router.post('/', authenticateJWT, validateCreateReservation, handleValidationErrors, async (req: any, res: express.Response) => {
    try {
        const { eventId, serviceId, productId, providerId, numberOfSpots, paymentMethod, notes } = req.body;

        const spots = numberOfSpots || 1;

        // ── Derivar precio y validar el evento desde la DB ────────────────
        // El cliente NUNCA manda el precio: sale de la base (ver abajo).
        let unitPrice = 0;
        let event: any = null;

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
            unitPrice = Number(event.price) || 0;

            // El proveedor de la reserva DEBE ser el dueño del evento.
            if (Number(event.provider_id) !== Number(providerId)) {
                return res.status(403).json({ error: 'Forbidden: providerId does not match the event owner' });
            }

            // Guard de cupos (double-booking): contamos las reservas reales
            // que retienen lugar, no un contador desincronizado.
            const held = await ReservationModel.countHeldSpots(Number(eventId));
            const max = Number(event.max_participants) || 0;
            if (max > 0 && held + spots > max) {
                return res.status(409).json({
                    error: 'not_enough_spots',
                    message: `Solo quedan ${Math.max(0, max - held)} lugares disponibles.`,
                });
            }
        } else if (serviceId) {
            const serviceRes = await query('SELECT price FROM services WHERE id = $1', [serviceId]);
            unitPrice = Number(serviceRes[0]?.price) || 0;
        } else if (productId) {
            const productRes = await query('SELECT price FROM products WHERE id = $1', [productId]);
            unitPrice = Number(productRes[0]?.price) || 0;
        }

        const totalPrice = unitPrice * spots;

        // ── Toda reserva nace PENDING ────────────────────────────────────
        // El proveedor la aprueba; recién ahí se cobra (o se confirma si es gratis).
        const result = await ReservationModel.createReservation({
            eventId,
            serviceId,
            productId,
            providerId,
            numberOfSpots: spots,
            paymentMethod,
            notes,
            totalPrice,
            userId: req.user.userId,
            status: 'pending',
            paymentStatus: 'pending'
        });

        // Aviso al organizador: tiene una reserva por aprobar.
        if (event) {
            try {
                const providerRows: any[] = await query(
                    `SELECT name, email FROM users WHERE id = $1 LIMIT 1`,
                    [providerId]
                );
                const provider = providerRows[0];
                const buyerRows: any[] = await query(
                    `SELECT name, email FROM users WHERE id = $1 LIMIT 1`,
                    [req.user.userId]
                );
                const buyer = buyerRows[0];

                if (provider?.email) {
                    await sendNewReservationToProvider({
                        providerEmail: provider.email,
                        providerName: provider.name || 'Organizador',
                        guestName: buyer?.name || 'Alguien',
                        guestEmail: buyer?.email || '',
                        eventTitle: event.title,
                        eventDate: event.date,
                        eventTime: event.start_time,
                        numberOfSpots: spots,
                        totalPrice,
                        appUrl: appUrl('/services'),
                    });
                }

                await notifyUser(
                    Number(providerId),
                    'Nueva reserva por aprobar',
                    `${buyer?.name || 'Alguien'} reservó ${spots} ${spots === 1 ? 'lugar' : 'lugares'} para "${event.title}".`,
                    'reservation'
                );
                await notifyUser(
                    req.user.userId,
                    'Reserva solicitada',
                    `Tu solicitud para "${event.title}" quedó pendiente de aprobación.`,
                    'reservation'
                );
            } catch (err: any) {
                console.error('[reservations] error avisando al proveedor:', err?.message);
            }
        }

        res.status(201).json({
            id: result.lastID,
            message: 'Reservation created',
            status: 'pending',
            paymentStatus: 'pending',
            totalPrice,
        });
    } catch (error: any) {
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
            // Un evento gratis se confirma directo (no hay nada que cobrar).
            const price = Number(reservation.event_price ?? reservation.total_price) || 0;
            if (price <= 0) {
                await ReservationModel.updateReservationStatus(id, 'confirmed', 'free');
                if (eventId) {
                    await ReservationModel.adjustEventParticipants(eventId, Number(reservation.number_of_spots) || 1);
                }
                await notifyUser(
                    reservation.user_id,
                    'Reserva confirmada',
                    `Tu reserva para "${reservation.event_title}" fue confirmada.`,
                    'reservation'
                );
                await sendReservationEmail({
                    guestName: reservation.user_name || 'Alguien',
                    guestEmail: reservation.user_email || '',
                    eventTitle: reservation.event_title || 'Evento',
                    eventDate: reservation.event_date || '',
                    eventTime: reservation.event_start_time || '',
                    eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
                    providerName: reservation.provider_name || 'Club Sincrónica',
                    numberOfSpots: Number(reservation.number_of_spots) || 1,
                    totalPrice: Number(reservation.total_price) || 0,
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
                        title: reservation.event_title || `Reserva #${id}`,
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
                    ? `Tu reserva para "${reservation.event_title}" fue aprobada. Te enviamos el link de pago por email.`
                    : `Tu reserva para "${reservation.event_title}" fue aprobada. Te avisamos cuando esté listo el link de pago.`,
                'reservation'
            );

            // Al guest le llega el email con el link para formalizar el pago.
            if (checkoutUrl) {
                await sendReservationEmail({
                    guestName: reservation.user_name || 'Alguien',
                    guestEmail: reservation.user_email || '',
                    eventTitle: reservation.event_title || 'Evento',
                    eventDate: reservation.event_date || '',
                    eventTime: reservation.event_start_time || '',
                    eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
                    providerName: reservation.provider_name || 'Club Sincrónica',
                    numberOfSpots: Number(reservation.number_of_spots) || 1,
                    totalPrice: Number(reservation.total_price) || 0,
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
                `La reserva para "${reservation.event_title}" no pudo confirmarse.`,
                'reservation'
            );
            await sendReservationEmail({
                guestName: reservation.user_name || 'Alguien',
                guestEmail: reservation.user_email || '',
                eventTitle: reservation.event_title || 'Evento',
                eventDate: reservation.event_date || '',
                eventTime: reservation.event_start_time || '',
                eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
                providerName: reservation.provider_name || 'Club Sincrónica',
                numberOfSpots: Number(reservation.number_of_spots) || 1,
                totalPrice: Number(reservation.total_price) || 0,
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
            `La reserva para "${reservation.event_title}" fue cancelada.`,
            'reservation'
        );
        await sendReservationEmail({
            guestName: reservation.user_name || 'Alguien',
            guestEmail: reservation.user_email || '',
            eventTitle: reservation.event_title || 'Evento',
            eventDate: reservation.event_date || '',
            eventTime: reservation.event_start_time || '',
            eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
            providerName: reservation.provider_name || 'Club Sincrónica',
            numberOfSpots: Number(reservation.number_of_spots) || 1,
            totalPrice: Number(reservation.total_price) || 0,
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
                guestName: reservation.user_name || 'Alguien',
                guestEmail: reservation.user_email || '',
                eventTitle: reservation.event_title || 'Evento',
                eventDate: reservation.event_date || '',
                eventTime: reservation.event_start_time || '',
                eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
                providerName: reservation.provider_name || 'Club Sincrónica',
                numberOfSpots: Number(reservation.number_of_spots) || 1,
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
            title: reservation.event_title || `Reserva #${id}`,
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
            guestName: reservation.user_name || 'Alguien',
            guestEmail: reservation.user_email || '',
            eventTitle: reservation.event_title || 'Evento',
            eventDate: reservation.event_date || '',
            eventTime: reservation.event_start_time || '',
            eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
            providerName: reservation.provider_name || 'Club Sincrónica',
            numberOfSpots: Number(reservation.number_of_spots) || 1,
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

        await notifyUser(
            reservation.user_id,
            'Reserva confirmada',
            `Tu reserva para "${reservation.event_title}" fue confirmada.`,
            'reservation'
        );
        await sendReservationEmail({
            guestName: reservation.user_name || 'Alguien',
            guestEmail: reservation.user_email || '',
            eventTitle: reservation.event_title || 'Evento',
            eventDate: reservation.event_date || '',
            eventTime: reservation.event_start_time || '',
            eventLocation: reservation.event_location || '', ...meetingPointForEmail(reservation),
            providerName: reservation.provider_name || 'Club Sincrónica',
            numberOfSpots: Number(reservation.number_of_spots) || 1,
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
