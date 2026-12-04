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
 * Cuentas del club. Cualquiera de estas puede **crear** eventos aunque en la
 * base no tenga `is_host = 1`.
 *
 * OJO (2026-12-04): esta lista NO da permiso para **editar o borrar** eventos
 * de otros. Eso lo decide el ROL en la DB (`admin`/`superuser`), que es lo que
 * valida el backend. Antes el front usaba esta lista para las dos cosas y
 * por eso a Eul arra le aparecía el lápiz sobre eventos ajenos y al guardar
 * daba 403.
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

/**
 * Rol de club **según la base** (no por lista de emails).
 *
 * El backend resuelve el permiso con el rol de la DB (`resolveCurrentRole`):
 * `admin` o `superuser` ⇒ puede editar/borrar eventos de otros. El front
 * tenía una lista de EMAILS de cuentas del club, y esa lista no coincide con
 * los roles de la DB: la cuenta real de Eul arra (`eularra@gmail.com`,
 * user #20) tiene role `user`, pero su email estaba en la lista ⇒ el front le
 * mostraba el lápiz de editar sobre eventos ajenos y al guardar el backend
 * respondía 403. Por eso el lápiz se decide por **dueño** y la papelera por
 * **rol de la DB** (ver `isEventOwner` / `hasAdminRole`).
 */
export function hasAdminRole(user?: Partial<User> | null): boolean {
  if (!user) return false;
  return CLUB_ADMIN_ROLES.includes((user.role || '').toLowerCase().trim());
}

/**
 * ¿El evento es del usuario logueado? (comparación por `String`, DNR 3: la API
 * devuelve `providerId` numérico y `currentUser.id` es string).
 */
export function isEventOwner(
  event: { providerId?: string | number; provider?: { id?: string | number } | null } | null | undefined,
  user?: Partial<User> | null
): boolean {
  if (!event || !user) return false;
  const providerId = event.providerId ?? event.provider?.id ?? '';
  return String(providerId) !== '' && String(providerId) === String(user.id ?? '');
}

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
 * ¿Puede administrar este evento?
 *
 * UNA sola regla, la misma que valida el backend (`routes/events.ts` PUT y
 * DELETE): **dueño** o cuenta con rol `admin`/`superuser` en la DB
 * (`resolveCurrentRole`).
 *
 * Antes esta función decidía por una lista de EMAILS de cuentas del club
 * (`CLUB_ADMIN_EMAILS`), que no coincide con los roles de la DB: la cuenta
 * real de Eul arra (`eularra@gmail.com`, user #20) tiene role `user`, pero
 * su email estaba en la lista ⇒ veía el lápiz de editar sobre eventos ajenos
 * y al guardar el backend respondía
 * "403 Forbidden: You do not own this event" (2026-12-04, reportado por
 * Mati).
 */
export function canManageEvent(
  event: { providerId?: string | number; provider?: { id?: string | number } | null } | null | undefined,
  user?: Partial<User> | null
): boolean {
  if (!event || !user) return false;
  return isEventOwner(event, user) || hasAdminRole(user);
}

export const CLUB_NAME = 'Club Sincrónica';
