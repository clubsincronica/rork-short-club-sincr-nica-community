// Identidad del Club Sincrónica dentro de la app.
// Los encuentros de temporada pertenecen a esta cuenta y son editables
// desde el calendario (horarios, fechas, cupos y precios).
import type { User } from '@/types/user';

/** Id ficticio del provider del club (id legacy, no numérico). */
export const CLUB_PROVIDER_ID = 'club-sincronica';

/**
 * Id REAL (numérico) del provider de los eventos del club en la base real.
 * En la API los eventos vienen con provider_id numérico; los mocks usan
 * 'club-sincronica'. Hay que comparar contra ambos.
 */
export const CLUB_PROVIDER_USER_ID = '1';

export const CLUB_OWNER_EMAIL = 'matias.cazeaux@gmail.com';

/**
 * Cuentas del club. Cualquiera de estas puede administrar los eventos
 * (crear/editar/borrar) aunque en la base no tenga is_host = 1.
 *
 * DNR: la cuenta real de Eul arra es `eularra@gmail.com` (user id 20 en
 * prod). Estaba anotada como `eu.larra@gmail.com` (con punto), así que NO
 * coincidía nunca con el email de la sesión y quedaba sin permisos de
 * club (no podía crear eventos ni gestionar los del club).
 */
export const CLUB_ADMIN_EMAILS = [
  'matias.cazeaux@gmail.com',
  'tom_weasley@hotmail.com',
  'eularra@gmail.com',
  'eu.larra@gmail.com',
];

/** Roles del backend que también habilitan la gestión de eventos. */
export const CLUB_ADMIN_ROLES = ['admin', 'superuser'];

export function isClubAdmin(user?: Partial<User> | null): boolean {
  if (!user) return false;
  const email = (user.email || '').toLowerCase().trim();
  const role = (user.role || '').toLowerCase().trim();
  return CLUB_ADMIN_EMAILS.includes(email) || CLUB_ADMIN_ROLES.includes(role);
}

/**
 * Permiso de gestión de eventos. El backend (POST /api/events) NO exige
 * is_host: usa el userId del JWT como provider. Antes el front sí lo exigía
 * y, como ninguna cuenta tiene is_host = 1, nadie podía crear eventos.
 */
export function canManageEvents(user?: Partial<User> | null): boolean {
  if (!user) return false;
  if (user.isServiceProvider) return true;
  return isClubAdmin(user);
}

/**
 * Un evento es "del club" si pertenece al usuario logueado o a una de las
 * cuentas administradoras del club.
 */
export function canManageEvent(
  event: { providerId?: string; provider?: { email?: string } | null } | null | undefined,
  user?: Partial<User> | null
): boolean {
  if (!event || !user) return false;
  if (String(event.providerId ?? '') === String(user.id ?? '')) return true;
  if (!isClubAdmin(user)) return false;

  const providerEmail = (event.provider?.email || '').toLowerCase().trim();
  return (
    CLUB_ADMIN_EMAILS.includes(providerEmail) ||
    String(event.providerId ?? '') === CLUB_PROVIDER_USER_ID ||
    event.providerId === CLUB_PROVIDER_ID
  );
}

export const CLUB_NAME = 'Club Sincrónica';
