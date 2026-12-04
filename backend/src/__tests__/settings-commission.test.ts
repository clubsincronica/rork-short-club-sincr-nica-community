/**
 * `GET /api/settings/commission` (2026-12-04).
 *
 * El "calculador de comisiones" del flow de creación muestra el porcentaje
 * REAL de la plataforma. Como ese valor lo cambia el admin desde el panel
 * (`platform_settings.commission_rate`), el front lo lee de acá.
 *
 * Se cubre:
 *  · que devuelva el `commission_rate` que dice el modelo,
 *  · que sea público (sin sesión): es sólo un porcentaje,
 *  · que si el modelo falla devuelva 500 con un mensaje claro.
 */
const mockGetCommissionRate = jest.fn();

jest.mock('../models/transaction', () => ({
  getCommissionRate: (...a: any[]) => mockGetCommissionRate(...a),
}));

import request from 'supertest';
import express from 'express';
import settingsRouter from '../routes/settings';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/settings', settingsRouter);
  return app;
}

describe('GET /api/settings/commission', () => {
  beforeEach(() => {
    mockGetCommissionRate.mockReset();
  });

  it('devuelve el commission_rate del modelo', async () => {
    mockGetCommissionRate.mockResolvedValue(0.02);
    const res = await request(makeApp()).get('/api/settings/commission');
    expect(res.status).toBe(200);
    expect(res.body.commission_rate).toBe(0.02);
  });

  it('es público: no hace falta sesión', async () => {
    mockGetCommissionRate.mockResolvedValue(0.04);
    const res = await request(makeApp()).get('/api/settings/commission');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('commission_rate');
  });

  it('propaga un valor inválido sin romper (usa 2% por defecto)', async () => {
    mockGetCommissionRate.mockResolvedValue(NaN);
    const res = await request(makeApp()).get('/api/settings/commission');
    expect(res.status).toBe(200);
    expect(res.body.commission_rate).toBe(0.02);
  });

  it('devuelve 500 si el modelo falla', async () => {
    mockGetCommissionRate.mockRejectedValue(new Error('boom'));
    const res = await request(makeApp()).get('/api/settings/commission');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Failed to fetch commission rate');
  });
});
