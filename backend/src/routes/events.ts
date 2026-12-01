import express from 'express';
import { body, param, validationResult } from 'express-validator';
import { eventQueries } from '../models/database-sqljs';
import { authenticateJWT } from '../middleware/security';
import { isPublicImageUrl, storedImageBytes } from '../services/image-url';

const router = express.Router();

// Get all events
router.get('/', async (req, res) => {
    try {
        const events = await eventQueries.getEvents();
        res.json(events);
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
            const eventData = {
                ...req.body,
                providerId: req.user.userId
            };

            const result = await eventQueries.createEvent(eventData);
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
        res.json(events);
    } catch (error) {
        console.error('Error fetching provider events:', error);
        res.status(500).json({ error: 'Failed to fetch provider events' });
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

        const stored = await eventQueries.getImage(id);
        if (!stored) return res.status(404).json({ error: 'Event has no image' });

        // Already hosted elsewhere (http/https): redirect instead of proxying.
        if (isPublicImageUrl(stored)) {
            return res.redirect(302, stored);
        }

        const decoded = storedImageBytes(stored);
        if (!decoded) return res.status(404).json({ error: 'Stored image is not valid' });

        res.set('Content-Type', decoded.mime);
        res.set('Cache-Control', 'public, max-age=86400');
        res.set('Content-Length', String(decoded.buffer.length));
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
        if (event.provider_id !== req.user.userId && req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: You do not own this event' });
        }

        await eventQueries.updateEvent(id, req.body);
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
        if (event.provider_id !== req.user.userId && req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Forbidden: You do not own this event' });
        }

        await eventQueries.deleteEvent(id);
        res.json({ message: 'Event deleted successfully' });
    } catch (error: any) {
        console.error('Error deleting event:', error);
        res.status(500).json({ error: error.message });
    }
});

export default router;
