# Plan — Wiring real del backend (auth + calendario + reservas)

Fecha: 2026-11-28
Estado: en ejecución

## Síntomas reportados

1. `OnTodayBoard` muestra eventos mock.
2. Wizard "Crear Evento": el botón final no hace nada.
3. Tab Perfil muestra login aunque el usuario ya inició sesión; el botón de login no responde.
4. Eventos creados y reservas inaccesibles / todo parece mock.

## Causas raíz verificadas

- `hooks/calendar-store.ts` siembra `seasonCalendarEvents` (mocks) en AsyncStorage y nunca llama a la API.
- `react-native-web@0.20` implementa `Alert.alert` como no-op (`static alert() {}`): ningún aviso/confirmación
  se ve en web y los callbacks `onPress` (p. ej. `router.back()`) nunca corren.
- `add-event.tsx` y `calendar.tsx` bloquean la creación con `currentUser.isServiceProvider`, campo que el
  backend nunca devuelve (devuelve `isHost` y `role`).
- `user-store.login()` captura el error y devuelve `{user:null}`; `login.tsx` navega igual → sesión falsa.
- Validación de password: cliente mínimo 6, backend mínimo 8 (`validateAuth`).
- `profile.handleSignup()` usa `loginForm` en vez de `signupForm`.
- Backend vivo: `GET /api/events` 200 y preflight CORS 204 para el origen de EAS Hosting.

## Cambios

1. `utils/api.ts`: cliente HTTP con base URL, JWT desde AsyncStorage y errores tipados (sin tragar fallos).
2. `utils/alert-web.ts`: polyfill de `Alert.alert` en web (`window.alert/confirm`) importado en `_layout`.
3. `hooks/user-store.ts`: auth real, normalización de usuario (`isServiceProvider = isHost || role`), token,
   errores propagados, perfil contra `PUT /api/users/:id`.
4. `app/login.tsx`: navegar solo con login exitoso, error inline, mínimo 8.
5. `app/(tabs)/profile.tsx`: login/signup async con error visible, signup con el formulario correcto.
6. `hooks/calendar-store.ts`: eventos y reservas contra `/api/events` y `/api/reservations`; AsyncStorage solo
   como caché de eventos y para carrito/settings.
7. `backend/src/routes/reservations.ts`: permitir que el dueño de la reserva la cancele (además del provider).
8. Gate: `npx tsc --noEmit` acotado + `npx expo export -p web`.

## Fuera de alcance (siguiente fase)

- Servicios, lodging, food y messages siguen con mocks.
- Migrar el cronograma de temporada (`seasonCalendarEvents`) a la base Postgres.
