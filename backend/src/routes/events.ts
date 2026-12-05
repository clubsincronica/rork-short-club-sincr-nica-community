import express from 'express';
import { body, param, validationResult } from 'express-validator';
import { eventQueries } from '../models/database-sqljs';
import { authenticateJWT } from '../middleware/security';
import { resolveCurrentRole } from '../middleware/roles';
import { isPublicImageUrl, storedImageBytes, requestOrigin, absoluteImageUrl } from '../services/image-url';
import { externalizeImage } from '../services/cloudinary';
import { getCachedImage, setCachedImage, invalidateImageCache } from '../services/image-cache';
import { geocodeAddress } from '../services/geocode';

const router = express.Router();

/**
 * Completa `latitude`/`longitude` con Nominatim si vienen vacías y hay una
 * dirección (`location`). Nunca falla: si no se puede geocodificar, el evento
 * se guarda igual y el email mostrará sólo la dirección en texto.
 */
async function withGeocode(eventData: any): Promise<any> {
    const hasCoords =
        Number.isFinite(Number(eventData.latitude)) && Number.isFinite(Number(eventData.longitude));
    if (hasCoords || !eventData.location) return eventData;

    const coords = await geocodeAddress(eventData.location);
    if (!coords) return eventData;

    return { ...eventData, ...coords };
}

/**
 * Convierte las rutas de imagen relativas (`/api/events/:id/image`) en URLs
 * absolutas usando el origen de la petición. Así el listado funciona aunque
 * no haya `API_BASE_URL` configurado en el hosting.
 */
function withAbsoluteImages(req: any, events: any[]): any[] {
    const origin = requestOrigin(req);
    if (!origin) return events;
    return events.map((event) =>
        event && event.image ? { ...event, image: absoluteImageUrl(origin, event.image) } : event
    );
}

// Get all events
router.get('/', async (req, res) => {
    try {
        const events = await eventQueries.getEvents();
        res.json(withAbsoluteImages(req, events));
    } catch (error) {
        console.error('Error fetching events:', error);
        res.status(500).json({ error: 'Failed to fetch events' });
    }
});

// Create new event
router.post(
    '/',
    authenticateJWT,
    [
        body('title').notEmpty().withMessage('Title is required'),
        body('category').notEmpty().withMessage('Category is required'),
        body('date').notEmpty().withMessage('Date is required (YYYY-MM-DD)'),
        body('startTime').notEmpty().withMessage('Start time is required (HH:MM)'),
        body('endTime').notEmpty().withMessage('End time is required (HH:MM)'),
    ],
    async (req: any, res: express.Response) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        try {
            const eventData = await withGeocode({
                ...req.body,
                providerId: req.user.userId
            });

            // La foto va al CDN de Cloudinary (si está configurado): la base
            // guarda sólo la URL y la imagen NO sale de Neon (DNR 87/DNR 92).
            if (eventData.image !== undefined) {
                eventData.image = await externalizeImage(eventData.image, {
                    kind: 'event',
                    folder: 'club/events'
                });
            }

            const result = await eventQueries.createEvent(eventData);
            invalidateImageCache();
            res.status(201).json({
                message: 'Event created',
                id: result.lastID,
                ...eventData
            });
        } catch (error: any) {
            console.error('Error creating event:', error);
            res.status(500).json({ error: error.message });
        }
    }
);

// Get events by provider
router.get('/provider/:userId', async (req, res) => {
    try {
        const userId = parseInt(req.params.userId);
        const events = await eventQueries.getEventsByProvider(userId);
        res.json(withAbsoluteImages(req, events));
    } catch (error) {
        console.error('Error fetching provider events:', error);
        res.status(500).json({ error: 'Failed to fetch provider events' });
    }
});

// Get event by ID
// Lo usa el checkout unificado para resolver el ítem antes de comprar.
router.get('/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ error: 'Invalid event id' });
        }

        const event = await eventQueries.getEventById(id);
        if (!event) return res.status(404).json({ error: 'Event not found' });

        res.json(withAbsoluteImages(req, [event])[0]);
    } catch (error) {
        console.error('Error fetching event:', error);
        res.status(500).json({ error: 'Failed to fetch event' });
    }
});

// Get event image (stored as a data-URI in the `image` column)
// The list endpoint returns a public URL pointing here, so that
// `GET /api/events` stays light even when every event has a photo.
router.get('/:id/image', async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (!Number.isInteger(id) || id < 1) {
            return res.status(400).json({ error: 'Invalid event id' });
        }

        // Caché en memoria: la foto ya decodificada se sirve sin volver a
        // tironear la columna a Neon (cada lectura en frío cuesta ~1,75 MB
        // de la cuota de transferencia del plan Free — DNR 87).
        // `X-Image-Cache` deja visible en prod si el HIT está funcionando.
        const cached = getCachedImage(id);
        if (cached) {
            res.set('Content-Type', cached.mime);
            res.set('Cache-Control', 'public, max-age=86400');
            res.set('Content-Length', String(cached.buffer.length));
            res.set('X-Image-Cache', 'HIT');
            return res.send(cached.buffer);
        }

        const stored = await eventQueries.getImage(id);
        if (!stored) return res.status(404).json({ error: 'Event has no image' });

        // Already hosted elsewhere (http/https): redirect instead of proxying.
        if (isPublicImageUrl(stored)) {
            return res.redirect(302, stored);
        }

        const decoded = storedImageBytes(stored);
        if (!decoded) return res.status(404).json({ error: 'Stored image is not valid' });

        setCachedImage(id, decoded.mime, decoded.buffer);
        res.set('Content-Type', decoded.mime);
        res.set('Cache-Control', 'public, max-age=86400');
        res.set('Content-Length', String(decoded.buffer.length));
        res.set('X-Image-Cache', 'MISS');
        return res.send(decoded.buffer);
    } catch (error: any) {
        console.error('Error serving event image:', error);
        res.status(500).json({ error: 'Failed to serve image' });
    }
});

// Update event
router.put('/:id', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);

        // IDOR Check
        const allEvents = await eventQueries.getEvents();
        const event = allEvents.find((e: any) => e.id === id);
        if (!event) return res.status(404).json({ error: 'Event not found' });
        // El rol se resuelve desde la DB (el del JWT puede estar viejo) y
        // `superuser` (admin del club) puede editar eventos de otros.
        const role = await resolveCurrentRole(req);
        const isPrivileged = role === 'admin' || role === 'superuser';
        if (String(event.provider_id) !== String(req.user.userId) && !isPrivileged) {
            return res.status(403).json({ error: 'Forbidden: You do not own this event' });
        }

        // Geocodificar sólo si cambió la dirección y no vienen coordenadas.
        // Si ya las tiene el evento, se conservan (evita un request a
        // Nominatim en cada edición que no toca la ubicación).
        const bodyHasLocation = typeof req.body.location === 'string' && req.body.location.trim();
        const locationChanged = bodyHasLocation && req.body.location !== event.location;
        let payload = req.body;
        if (locationChanged) {
            const hasCoords =
                Number.isFinite(Number(req.body.latitude)) && Number.isFinite(Number(req.body.longitude));
            if (!hasCoords) {
                const coords = await geocodeAddress(req.body.location);
                payload = coords ? { ...req.body, ...coords } : req.body;
            }
        }

        // Foto nueva ⇒ al CDN de Cloudinary (si está configurado).
        if (payload.image !== undefined) {
            payload = {
                ...payload,
                image: await externalizeImage(payload.image, {
                    kind: 'event',
                    folder: 'club/events'
                })
            };
        }

        await eventQueries.updateEvent(id, payload);
        invalidateImageCache();
        res.json({ message: 'Event updated successfully' });
    } catch (error: any) {
        console.error('Error updating event:', error);
        res.status(500).json({ error: error.message });
    }
});

// Delete event
router.delete('/:id', authenticateJWT, async (req: any, res: express.Response) => {
    try {
        const id = parseInt(req.params.id);

        // IDOR Check
        const allEvents = await eventQueries.getEvents();
        const event = allEvents.find((e: any) => e.id === id);
        if (!event) return res.status(404).json({ error: 'Event not found' });
        // El rol se resuelve desde la DB (el del JWT puede estar viejo) y
        // `superuser` (admin del club) puede borrar eventos de otros: si no,
        // un evento de prueba de otro proveedor quedaba impagable de borrar.
        const role = await resolveCurrentRole(req);
        const isPrivileged = role === 'admin' || role === 'superuser';
        if (String(event.provider_id) !== String(req.user.userId) && !isPrivileged) {
            return res.status(403).json({ error: 'Forbidden: You do not own this event' });
        }

        await eventQueries.deleteEvent(id);
        invalidateImageCache();
        res.json({ message: 'Event deleted successfully' });
    } catch (error: any) {
        console.error('Error deleting event:', error);
        res.status(500).json({ error: error.message });
    }
});

export default router;
