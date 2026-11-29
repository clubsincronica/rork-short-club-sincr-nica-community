/**
 * Cuentas administradoras de la plataforma (Club Sincrónica).
 *
 * El rol vive en `users.role` en la base. Estas cuentas se elevan a
 * `superuser` de forma idempotente en cada arranque del backend
 * (ver `initializeDatabase` en models/database-sqljs.ts), para que la tab
 * Admin del front (stats, usuarios, % de ganancia / commission_rate) funcione
 * sin depender de correr scripts manuales contra la base.
 *
 * Si necesitás sacarle el rol a alguien, sacalo de esta lista y redeployá.
 */
export const CLUB_SUPERUSER_EMAILS = [
  'matias.cazeaux@gmail.com',
  'eu.larra@gmail.com',
];
