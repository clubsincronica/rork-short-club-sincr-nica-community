import { Router, Request, Response } from 'express';
import { getCommissionRate } from '../models/transaction';

/**
 * Ajustes públicos de la plataforma.
 *
 * `GET /api/settings/commission`
 *
 * Existe para que el "calculador de comisiones" del flow de creación
 * (2026-12-04, pedido de Mati) muestre el valor REAL y no uno inventado:
 * la comisión de la plataforma se cambia desde el panel de admin
 * (`platform_settings.commission_rate`) y el usuario tiene que ver cuánto
 * va a cobrar de verdad antes de poner el precio.
 *
 * Es público a propósito: no expone secretos, sólo un porcentaje.
 */

const router = Router();

router.get('/commission', async (_req: Request, res: Response) => {
  try {
    const commissionRate = await getCommissionRate();
    res.json({
      commission_rate: Number.isFinite(commissionRate) ? commissionRate : 0.02,
    });
  } catch (error) {
    console.error('Settings commission GET error:', error);
    res.status(500).json({ error: 'Failed to fetch commission rate' });
  }
});

export default router;
