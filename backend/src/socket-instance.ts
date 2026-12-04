/**
 * Instancia de Socket.IO compartida.
 *
 * Las rutas HTTP necesitan emitir `message:new` (por ejemplo el envío de
 * mensajes por HTTP como fallback del socket). `server.ts` crea el `io` y
 * lo registra acá; las rutas lo leen con `getIO()`.
 *
 * Se usa un registro diferido (no un import directo de `server.ts`) para no
 * crear un ciclo de imports: `server.ts` importa las rutas y las rutas
 * necesitan el `io`.
 */
import type { Server as IOServer } from 'socket.io';

let ioInstance: IOServer | null = null;

export function setIO(io: IOServer): void {
  ioInstance = io;
}

export function getIO(): IOServer | null {
  return ioInstance;
}
