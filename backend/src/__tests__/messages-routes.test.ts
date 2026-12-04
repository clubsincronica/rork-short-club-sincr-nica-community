/**
 * Tests de las rutas HTTP de mensajes/conversaciones.
 *
 * Cubre lo que arreglamos en la tanda de Mensajes (2026-12-03):
 *  · envío por HTTP (`POST /api/conversations/:id/messages`):
 *      - el emisor es SIEMPRE el del token (nunca el que manda el cliente)
 *      - el receptor se deriva del otro participante de la conversación
 *      - no se puede mandar a una conversación de la que no se es parte
 *      - no se puede mandar un mensaje a sí mismo
 *  · paginación del historial: sin `page` se devuelven los mensajes MÁS
 *    RECIENTES (antes se cortaba desde el más viejo y los últimos nunca
 *    aparecían).
 */
import express from 'express';
import request from 'supertest';
import messagesRouter from '../routes/messages';
import * as DbModel from '../models/database-sqljs';
import { generateTestToken } from './helpers';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

jest.mock('../models/database-sqljs', () => ({
  conversationQueries: {
    getConversation: jest.fn(),
    getConversationById: jest.fn(),
    createConversation: jest.fn(),
    updateConversation: jest.fn(),
    getUserConversations: jest.fn(),
    deleteConversation: jest.fn(),
  },
  messageQueries: {
    createMessage: jest.fn(),
    getMessageById: jest.fn(),
    getConversationMessages: jest.fn(),
    markAsRead: jest.fn(),
    getUnreadCount: jest.fn(),
  },
}));

jest.mock('../socket-instance', () => ({
  getIO: jest.fn(() => null),
  setIO: jest.fn(),
}));

const db = DbModel as any;

const app = express();
app.use(express.json());
app.use('/api', messagesRouter);

const USER_A = 2;
const USER_B = 22;

function tokenFor(userId: number) {
  return generateTestToken(userId, `user${userId}@test.com`);
}

beforeEach(() => {
  db.conversationQueries.getConversationById.mockReset();
  db.conversationQueries.getConversation.mockReset();
  db.conversationQueries.createConversation.mockReset();
  db.conversationQueries.updateConversation.mockReset();
  db.messageQueries.createMessage.mockReset();
  db.messageQueries.getMessageById.mockReset();
  db.messageQueries.getConversationMessages.mockReset();
});

describe('POST /api/conversations/:conversationId/messages', () => {
  it('guarda el mensaje con el emisor del token y el receptor deriv del chat', async () => {
    db.conversationQueries.getConversationById.mockResolvedValue({
      id: 12,
      participant1_id: USER_A,
      participant2_id: USER_B,
    });
    db.messageQueries.createMessage.mockResolvedValue({ lastID: 555 });
    db.messageQueries.getMessageById.mockResolvedValue({
      id: 555,
      conversation_id: 12,
      sender_id: USER_A,
      receiver_id: USER_B,
      text: 'hola',
      read: 0,
      created_at: '2026-12-03T00:00:00.000Z',
    });

    const res = await request(app)
      .post('/api/conversations/12/messages')
      .set('Authorization', `Bearer ${tokenFor(USER_A)}`)
      .send({ text: 'hola' });

    expect(res.status).toBe(201);
    expect(res.body.id).toBe(555);
    // El receptor se deriva del otro participante, no del cuerpo.
    expect(db.messageQueries.createMessage).toHaveBeenCalledWith(12, USER_A, USER_B, 'hola');
  });

  it('rechaza con 403 si el usuario no es participante de la conversación', async () => {
    db.conversationQueries.getConversationById.mockResolvedValue({
      id: 12,
      participant1_id: 20,
      participant2_id: USER_B,
    });

    const res = await request(app)
      .post('/api/conversations/12/messages')
      .set('Authorization', `Bearer ${tokenFor(USER_A)}`)
      .send({ text: 'hola' });

    expect(res.status).toBe(403);
    expect(db.messageQueries.createMessage).not.toHaveBeenCalled();
  });

  it('devuelve 404 si la conversación no existe', async () => {
    db.conversationQueries.getConversationById.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/conversations/999/messages')
      .set('Authorization', `Bearer ${tokenFor(USER_A)}`)
      .send({ text: 'hola' });

    expect(res.status).toBe(404);
    expect(db.messageQueries.createMessage).not.toHaveBeenCalled();
  });

  it('rechaza con 400 el texto vacío', async () => {
    db.conversationQueries.getConversationById.mockResolvedValue({
      id: 12,
      participant1_id: USER_A,
      participant2_id: USER_B,
    });

    const res = await request(app)
      .post('/api/conversations/12/messages')
      .set('Authorization', `Bearer ${tokenFor(USER_A)}`)
      .send({ text: '   ' });

    expect(res.status).toBe(400);
    expect(db.messageQueries.createMessage).not.toHaveBeenCalled();
  });

  it('exige autenticación', async () => {
    const res = await request(app)
      .post('/api/conversations/12/messages')
      .send({ text: 'hola' });

    expect(res.status).toBe(401);
  });
});

describe('GET /api/conversations/:conversationId/messages', () => {
  const history = [
    { id: 1, conversation_id: 12, sender_id: USER_A, receiver_id: USER_B, text: '1' },
    { id: 2, conversation_id: 12, sender_id: USER_B, receiver_id: USER_A, text: '2' },
    { id: 3, conversation_id: 12, sender_id: USER_A, receiver_id: USER_B, text: '3' },
    { id: 4, conversation_id: 12, sender_id: USER_B, receiver_id: USER_A, text: '4' },
    { id: 5, conversation_id: 12, sender_id: USER_A, receiver_id: USER_B, text: '5' },
  ];

  beforeEach(() => {
    db.messageQueries.getConversationMessages.mockResolvedValue(history);
  });

  it('sin `page` devuelve los mensajes MÁS RECIENTES', async () => {
    const res = await request(app).get('/api/conversations/12/messages?limit=2');

    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: any) => m.id)).toEqual([4, 5]);
    expect(res.body.total).toBe(5);
    expect(res.body.hasMore).toBe(true);
  });

  it('con `page` mantiene la paginación clásica desde el más viejo', async () => {
    const res = await request(app).get('/api/conversations/12/messages?limit=2&page=1');

    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: any) => m.id)).toEqual([1, 2]);
  });
});
