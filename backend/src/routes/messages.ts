import express, { Request, Response } from 'express';
import { conversationQueries, messageQueries } from '../models/database-sqljs';
import { parseIntSafe, authenticateJWT } from '../middleware/security';
import { getIO } from '../socket-instance';
import {
  validateConversationId,
  validateCreateConversation,
  validateMarkAsRead,
  validateMessagePagination,
  validateUserId,
  handleValidationErrors,
} from '../middleware/validation';

const router = express.Router();

// Get user's conversations
router.get('/conversations/user/:id', validateUserId, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const userId = parseIntSafe(req.params.id, 'user ID');
    const conversations: any[] = await conversationQueries.getUserConversations(userId);
    res.json(conversations);
  } catch (error) {
    console.error('Get conversations error:', error);
    res.status(500).json({ error: 'Failed to get conversations' });
  }
});

// ... (other routes) ...

// Get unread message count
router.get('/messages/unread/:userId', validateUserId, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const userId = parseIntSafe(req.params.userId, 'user ID');
    const result: any = await messageQueries.getUnreadCount(userId);
    res.json({ count: result.count });
  } catch (error) {
    console.error('Get unread count error:', error);
    res.status(500).json({ error: 'Failed to get unread count' });
  }
});

router.get('/conversations/:conversationId/messages', validateConversationId, validateMessagePagination, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const conversationId = parseIntSafe(req.params.conversationId, 'conversation ID');
    const hasPage = req.query.page !== undefined;
    const page = req.query.page ? parseIntSafe(req.query.page, 'page', 1) : 1;
    const limit = req.query.limit ? parseIntSafe(req.query.limit, 'limit', 1, 100) : 50;

    const messages = await messageQueries.getConversationMessages(conversationId);

    // Paginación:
    //  · con `page` explícita → paginación clásica desde el más viejo
    //    (comportamiento histórico, no se rompe).
    //  · sin `page` → se devuelven los ÚLTIMOS `limit` mensajes (los más
    //    recientes) en orden cronológico. Antes se cortaba desde el inicio
    //    (`slice(0, limit)`) ⇒ en una conversación con más de `limit`
    //    mensajes los últimos NUNCA aparecían: el mensaje que acababas de
    //    enviar no se veía ("algunos se mandan y otros no los veo").
    let paginatedMessages: any[];
    let startIndex: number;
    let endIndex: number;

    if (hasPage) {
      startIndex = (page - 1) * limit;
      endIndex = startIndex + limit;
      paginatedMessages = messages.slice(startIndex, endIndex);
    } else {
      startIndex = Math.max(0, messages.length - limit);
      endIndex = messages.length;
      paginatedMessages = messages.slice(startIndex, endIndex);
    }

    res.json({
      messages: paginatedMessages,
      page,
      limit,
      total: messages.length,
      hasMore: startIndex > 0 || endIndex < messages.length
    });
  } catch (error) {
    console.error('Get messages error:', error);
    res.status(500).json({ error: 'Failed to get messages' });
  }
});

// Delete conversation and its messages
router.delete('/conversations/:conversationId', authenticateJWT, validateConversationId, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const conversationId = parseIntSafe(req.params.conversationId, 'conversation ID');
    const requesterId = req.user?.userId;

    if (!requesterId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const conversation: any = await conversationQueries.getConversationById(conversationId);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    const canDelete =
      req.user?.role === 'admin' ||
      Number(conversation.participant1_id) === Number(requesterId) ||
      Number(conversation.participant2_id) === Number(requesterId);

    if (!canDelete) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await conversationQueries.deleteConversation(conversationId);
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete conversation error:', error);
    return res.status(500).json({ error: 'Failed to delete conversation' });
  }
});

// Create or get conversation between two users
router.post('/conversations', authenticateJWT, validateCreateConversation, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const user1Id = parseIntSafe(req.body.user1Id, 'user1Id');
    const user2Id = parseIntSafe(req.body.user2Id, 'user2Id');

    // Check if conversation already exists
    let conversation: any = await conversationQueries.getConversation(user1Id, user2Id);

    if (!conversation) {
      // Create new conversation. Los participantes se guardan normalizados
      // (min/max) como en el resto del código; lo que se DEVUELVE también va
      // normalizado, si no el cliente recibe un `participant1_id` distinto
      // del de la fila real.
      const participant1 = Math.min(user1Id, user2Id);
      const participant2 = Math.max(user1Id, user2Id);
      const result = await conversationQueries.createConversation(participant1, participant2);
      conversation = { id: result.lastID, participant1_id: participant1, participant2_id: participant2 };
    }

    res.json(conversation);
  } catch (error) {
    console.error('Create conversation error:', error);
    res.status(500).json({ error: 'Failed to create conversation' });
  }
});

// Send a message over HTTP (fallback for the socket path).
//
// El envío por socket (`message:send`) es el camino principal, pero si el
// socket no está conectado el mensaje se quedaba en el aire: el front no
// tenía ninguna alternativa. Esta ruta aplica EXACTAMENTE las mismas
// validaciones que el socket:
//   · el emisor es el del token (nunca el que manda el cliente)
//   · el emisor tiene que ser participante de la conversación
//   · el receptor se deriva del otro participante (no del cliente)
//   · emisor y receptor no pueden ser la misma persona
router.post('/conversations/:conversationId/messages', authenticateJWT, validateConversationId, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const conversationId = parseIntSafe(req.params.conversationId, 'conversation ID');
    const senderId = Number((req.user as any).userId);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!text) {
      return res.status(400).json({ error: 'Message text is required' });
    }

    const conversation: any = await conversationQueries.getConversationById(conversationId);
    if (!conversation) {
      return res.status(404).json({ error: 'Conversation not found' });
    }

    const p1 = Number(conversation.participant1_id);
    const p2 = Number(conversation.participant2_id);

    if (p1 !== senderId && p2 !== senderId) {
      return res.status(403).json({ error: 'You are not a participant of this conversation' });
    }

    const receiverId = p1 === senderId ? p2 : p1;
    if (!receiverId || receiverId === senderId) {
      return res.status(400).json({ error: 'Could not resolve the recipient' });
    }

    const result = await messageQueries.createMessage(conversation.id, senderId, receiverId, text);
    await conversationQueries.updateConversation(conversation.id);

    const message: any = await messageQueries.getMessageById(result.lastID);
    if (!message) {
      return res.status(500).json({ error: 'Message saved but could not be retrieved' });
    }

    // Notificar por socket a los dos participantes (si están conectados).
    try {
      const io = getIO();
      if (io) {
        io.to(`user:${senderId}`).emit('message:new', message);
        io.to(`user:${receiverId}`).emit('message:new', message);
      }
    } catch (e) {
      // El socket es un extra: si falla, el mensaje ya está guardado.
      console.warn('Could not emit message:new over socket:', e);
    }

    res.status(201).json(message);
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// Mark messages as read
router.post('/conversations/:conversationId/read', validateConversationId, validateMarkAsRead, handleValidationErrors, async (req: Request, res: Response) => {
  try {
    const conversationId = parseIntSafe(req.params.conversationId, 'conversation ID');
    const userId = parseIntSafe(req.body.userId, 'user ID');
    await messageQueries.markAsRead(conversationId, userId);
    res.json({ success: true });
  } catch (error) {
    console.error('Mark as read error:', error);
    res.status(500).json({ error: 'Failed to mark messages as read' });
  }
});

export default router;
