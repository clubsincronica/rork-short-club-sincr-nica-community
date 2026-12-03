import { Request, Response, NextFunction } from 'express';

/**
 * Resuelve el rol ACTUAL del usuario desde la base.
 *
 * El JWT lleva el rol con el que se emitió, así que un token viejo seguiría
 * dando (o quitando) acceso aunque el rol haya cambiado en la DB. Para que la
 * promoción/revocación de roles surta efecto de inmediato, las rutas
 * sensible lo consultan en la DB.
 *
 * Si la consulta falla (SQLite en dev, tabla inexistente, etc.) devuelve
 * `null` y el caller usa el rol del JWT como fallback.
 */
async function fetchCurrentRole(userId: number): Promise<string | null> {
  try {
    // Lazy require: en dev con SQLite no hay Postgres configurado.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const pg = require('../db/postgres-client');
    const rows = await pg.query('SELECT role FROM users WHERE id = $1 LIMIT 1', [userId]);
    const role = rows && rows[0] ? rows[0].role : null;
    return role ? String(role) : null;
  } catch {
    return null;
  }
}

/**
 * Resuelve el rol ACTUAL del usuario (desde la DB, con fallback al JWT).
 *
 * Sirve para los handlers que necesitan una excepción por rol (p.ej. un
 * superuser que puede borrar un evento de otro) SIN dejar el endpoint como
 * "sólo admin": el rol del JWT puede estar viejo.
 */
export async function resolveCurrentRole(req: Request): Promise<string> {
    if (!req.user) return 'user';
    const dbRole = await fetchCurrentRole(req.user.userId);
    return dbRole || (req.user as any).role || 'user';
}

/**
 * Role-based authorization middleware
 */
export function requireRole(...allowedRoles: string[]) {
    return async (req: Request, res: Response, next: NextFunction) => {
        // User should be attached by authenticateJWT middleware
        if (!req.user) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        // El rol de la DB tiene prioridad: si el usuario fue promovido o
        // degradado, el cambio aplica sin esperar a que expire el JWT.
        const dbRole = await fetchCurrentRole(req.user.userId);
        const userRole = dbRole || (req.user as any).role || 'user';

        // Reflejamos el rol real en el request para los handlers siguientes.
        (req.user as any).role = userRole;

        if (!allowedRoles.includes(userRole)) {
            return res.status(403).json({
                error: 'Insufficient permissions',
                required: allowedRoles,
                current: userRole
            });
        }

        next();
    };
}

/**
 * Require admin or superuser role
 */
export function requireAdmin() {
    return requireRole('admin', 'superuser');
}

/**
 * Require superuser role only
 */
export function requireSuperUser() {
    return requireRole('superuser');
}

// Extend Express Request type to include role
declare global {
    namespace Express {
        interface Request {
            user?: {
                userId: number;
                email: string;
                role?: string;
            };
        }
    }
}
