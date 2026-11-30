# Diseño — Flujo de reservas: pending → aprobación → pago → confirmación

**Fecha:** 2026-11-30
**Owner:** Mati (Club Sincrónica)
**Estado:** propuesto → implementado

---

## 1. Problema

Hoy el flujo de reservas está roto en tres capas:

1. **La app no las muestra.** La pantalla *Servicios → Administrar Reservas* (`app/(tabs)/services.tsx`)
   construye la lista con **mocks hardcodeados** (`cartItems`, `notifications`, `followUpClients`,
   y `upcomingReservations` derivado de `useCalendar().upcomingEvents`, no de la API).
   El frontend **nunca** llama a `GET /api/reservations/provider/:userId`, que ya existe y funciona.
2. **La reserva "de Netlify" no llega a la app.** La reserva #9 (Marta de la Llosa, `user_id=28`)
   **sí está en la DB** (`POST /api/reservations` → 201). Lo que falta es que la app la muestre.
   Además quedó con `event_id: null` porque el payload de Netlify manda `eventId` pero la web
   de Netlify (`club-website`) resuelve el evento por un endpoint que **no devuelve el id real**.
   En la práctica: reserva huérfana, sin evento, invisible.
3. **No hay cobro ni confirmación.** `POST /api/reservations` deja `payment_status: pending`
   para siempre, `current_participants` **no se incrementa**, y no hay email.
   La web de Netlify muestra "Reserva confirmada" cuando en realidad no se cobró nada.

Además, los **flotantes del OnTodayBoard** llevan a `Algo salió mal` cuando el evento no está
en el store (carrera entre la navegación y la carga de `/api/events`).

---

## 2. Decisión de negocio (Mati)

> "Todas las reservas deberían quedar **pending** hasta ser **aprobadas**, y al aprobarse se cobrarían."

Reglas:

| Regla | Detalle |
|---|---|
| R1 | Toda reserva nace `status = 'pending'`, `payment_status = 'pending'`. **Nunca** `confirmed` al crearse. |
| R2 | El **proveedor** (anfitrión del evento) **aprueba o rechaza** desde *Administrar Reservas*. |
| R3 | Al **aprobar**, si el evento tiene precio > 0, se genera el **checkout de MercadoPago** del proveedor y el cliente paga. Si el evento es **gratis**, se confirma directo. |
| R4 | El **cobro** va al token MP del proveedor (el del anfitrión), con `marketplace_fee` = comisión de la app (3%). |
| R5 | Al confirmarse el pago → `status='confirmed'`, `payment_status='paid'`, se incrementa `current_participants` y se manda **email de confirmación**. |
| R6 | Cancelar una reserva confirmada **decrementa** `current_participants` y libera el cupo. |
| R7 | Los **cupos** (`max_participants`) se validan en el backend, contra reservas `confirmed` + `pending`. Es el guard de **double-booking**. |
| R8 | Todo correo sale desde **`clubsincronica@gmail.com`** (SMTP). |

---

## 3. Flujo

```
Cliente (app o web Netlify)
   │  POST /api/reservations { eventId, providerId, numberOfSpots, paymentMethod }
   ▼
[1] Backend valida: evento existe · providerId == owner del evento · hay cupo (R7)
    · der precio del evento (nunca del cliente)
    · INSERT status='pending', payment_status='pending'
    · NO incrementa current_participants todavía
   ▼
   │  respuesta 201 { id, status:'pending' }
   │
   │  (web Netlify: mostrar "Solicitud enviada, esperá la aprobación")
   ▼
Proveedor en la app → Servicios → Administrar Reservas
   │  PUT /api/reservations/:id/status { status: 'approved' | 'rejected' }
   ▼
[2] Si approved y price > 0:
      · genera Preference MP con el token del proveedor (R4)
      · marketplace_fee = 3% (commission_rate de platform_settings)
      · guarda transaction (pending) + checkout_session
      · reserva queda status='approved', payment_status='pending'
      · devuelve checkout_url al cliente
    Si approved y price == 0:
      · status='confirmed', payment_status='free'
      · current_participants++ (R5)
      · manda email de confirmación (R8)
   ▼
Cliente paga en MercadoPago
   │  POST /api/webhooks/mercadopago  (o approve manual desde la app)
   ▼
[3] Backend marca transaction='approved', reserva status='confirmed',
    payment_status='paid', current_participants++ (R5)
    · crea notification para el cliente
    · manda email de confirmación con los datos del evento (R8)
```

### Estados

| `status` | Significado | Quién lo mueve |
|---|---|---|
| `pending` | Solicitud enviada, esperando aprobación | sistema (creación) |
| `approved` | Aprobada, esperando pago | proveedor |
| `confirmed` | Pagada / gratis confirmada | sistema (webhook) o proveedor (gratis) |
| `rejected` | Rechazada por el proveedor | proveedor |
| `cancelled` | Cancelada por el cliente o el proveedor | cliente / proveedor |

### `payment_status`

`pending` → `paid` | `free` | `rejected` | `refunded`

---

## 4. Cambios

### Backend (`master`, deploy en Render)

| Archivo | Cambio |
|---|---|
| `backend/src/models/reservation.ts` | `getReservationsByProviderId` ya trae `user_name` + `event_title`. Agregar `countConfirmedSpots(eventId)` y `getReservationById` con `provider_name`. |
| `backend/src/models/event.ts` | `incrementCurrentParticipants` / `decrementCurrentParticipants` atómicos. |
| `backend/src/routes/reservations.ts` | Validar evento + ownership + cupos. Crear siempre `pending`. `PUT /:id/status` acepta `approved`/`rejected` (solo proveedor) y `confirmed` (solo si gratis). Nuevo `POST /:id/checkout/mercadopago`. |
| `backend/src/services/email.ts` | **Nuevo.** SMTP con `clubsincronica@gmail.com`. |
| `backend/src/services/mercadopago.ts` | **Nuevo.** Preference de checkout para una reserva (reusa la lógica de `spaces.ts`). |
| `backend/src/routes/webhooks.ts` | Al recibir un pago MP aprobado, localizar la reserva por `external_reference` y confirmarla + email. |
| `backend/src/config/club-admin.ts` | `getCommissionRate()` ya existe; se reusa. |

### Variables de entorno (Render)

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=clubsincronica@gmail.com
SMTP_PASS=<app password de Gmail>
EMAIL_FROM=Club Sincrónica <clubsincronica@gmail.com>
```

> La contraseña **nunca** va al repo (regla dura #1 del AGENTS.md). Se setea en Render.

### Frontend (`add/react-18`, deploy en EAS)

| Archivo | Cambio |
|---|---|
| `hooks/calendar-store.ts` | `fetchProviderReservations()`, `approveReservation()`, `rejectReservation()`, `checkoutReservation()`, `providerReservations` derivado. |
| `app/(tabs)/services.tsx` | **Reemplazar los mocks** por la API real. Tabs Pendientes / Confirmadas / Completadas con contadores reales. Botones Aprobar / Rechazar / Cobrar. |
| `app/event-detail.tsx` | Mostrar el estado real de la reserva (pending/approved/confirmed) y el botón de checkout cuando corresponda. |
| `components/OnTodayBoard.tsx` / `app/(tabs)/discover.tsx` | Navegación al detail **con fallback**: si el evento no está en el store, el detail lo busca por API en vez de romper. |

### Web Netlify (`club-website`)

- Mensaje honesto: "Solicitud enviada. El organizador la aprueba y te enviamos el link de pago."
- `club-website/src/lib/api.ts` debe mandar el **id real** del evento (hoy lo manda, pero hay que
  verificar que `findEventById` devuelva el id de la API y no un índice).

---

## 5. Guardas de seguridad

- **IDOR**: solo el proveedor del evento (o admin) puede aprobar/rechazar. Solo el cliente (o admin)
  puede cancelar su propia reserva. Verificado contra la DB, no contra el JWT.
- **Precio desde la DB**: el cliente nunca manda el precio.
- **Cupos**: validados contra `confirmed + pending` reales, no contra un contador desincronizado.
- **Transiciones de estado**: tabla explícita, no "cualquier estado desde cualquier estado".
- **SMTP credenciales**: solo por env var. `.env` fuera de git.

---

## 6. Criterios de aceptación

- [x] `GET /api/reservations/provider/:userId` devuelve las reservas reales (incluida la de Netlify).
- [x] *Servicios → Administrar Reservas* muestra la lista real, sin mocks.
- [x] Crear una reserva deja `status=pending`, `payment_status=pending`.
- [x] El proveedor puede aprobar → genera checkout MP.
- [x] Evento gratis: aprobar → `confirmed` + `current_participants++` + email.
- [x] Webhook MP aprobado → `confirmed` + `paid` + `current_participants++` + email.
- [x] Cancelar una confirmada → `current_participants--`.
- [x] Reservar sin cupo → **409**.
- [x] El flotante del OnTodayBoard abre el detail sin `Algo salió mal`.
- [x] La web de Netlify no dice "confirmada" si solo está pendiente.

---

## 7. Estado de la implementación (2026-11-30)

### Backend (`master`, deploy en Render)

| Cambio | Archivo | Commit |
|---|---|---|
| Máquina de estados + transiciones | `models/reservation.ts` | `3864ba3` |
| `countHeldSpots` (guard de cupos) | `models/reservation.ts` | `3864ba3` |
| `adjustEventParticipants` (+1 / -1) | `models/reservation.ts` | `3864ba3` |
| Alta con precio desde la DB + validación de ownership y cupos | `routes/reservations.ts` | `3864ba3` |
| Aprobar / rechazar / cancelar con IDOR contra la DB | `routes/reservations.ts` | `3864ba3` |
| Checkout MP de una reserva (token del proveedor + `marketplace_fee`) | `services/mercadopago.ts` | `3864ba3` |
| Emails transaccionales (SMTP) | `services/email.ts` | `3864ba3` |
| Confirmación desde el webhook de MP (idempotente) | `routes/webhooks.ts` | `3864ba3` |
| `transactions` ya no confirma reservas por su cuenta (evita doble cupo) | `models/transaction.ts` | `3864ba3` |
| Columna `reservations.checkout_url` (link de pago persistente) | `models/database-sqljs.ts` | `e0b14f3` |
| Aprobar genera el checkout y manda el email con el link | `routes/reservations.ts` | `e0b14f3` |
| `DELETE /api/reservations/:id` (solicitudes no cobradas) | `routes/reservations.ts` | `c416e90` |
| `/health` reporta si el SMTP está configurado | `server.ts` | `1133d7f` |
| Firma "Equipo de Club Sincrónica" + Ozzy en todo correo saliente | `services/email.ts` | `380ba48` |
| Timeouts cortos de SMTP (no bloquear la API 2 min) | `services/email.ts` | `3afc0f3` |
| Envío por **Gmail API** (HTTPS) con SMTP de respaldo | `services/gmail-api.ts` | `57a2de0` |
| Webhook MP: encuentra la reserva por `external_reference` | `routes/webhooks.ts` | `8f2194c` |
| Firma malformada del webhook → 400 (no 500) | `routes/webhooks.ts` | `8f2194c` |
| Circuit breaker del SMTP (10 min) | `services/email.ts` | `e5d8ef2` |
| `/health` dice el transporte del correo | `server.ts` | `2805c6a` |
| Reenvío del link de pago por email (sin crear otra preferencia) | `routes/reservations.ts` | `3d2597c` |
| Confirmar con los datos del aviso si la API de MP no responde | `routes/webhooks.ts` | `5a78963` |
| Cada preferencia lleva `notification_url` de nuestro webhook | `services/mercadopago.ts` | `2a6d91e` |
| Leer `data_id`/`type` del query (formato real de MP) | `routes/webhooks.ts` | `4cd5d42` |
| Aceptar el aviso legacy IPN sin reintentos de MP | `routes/webhooks.ts` | `667e806` |

### Frontend (`add/react-18`, deploy en EAS)

| Cambio | Archivo | Commit |
|---|---|---|
| Panel de reservas real (API, sin mocks) + tabs con conteos | `app/(tabs)/services.tsx` | `5c46f0b` |
| Aprobar / Rechazar / Cobrar / Marcar pagada | `app/(tabs)/services.tsx` | `5c46f0b` |
| `providerReservations` + acciones en el store | `hooks/calendar-store.ts` | `5c46f0b` |
| Banner de estado + botón "Completar pago" | `app/event-detail.tsx` | `5c46f0b` |
| Estados nuevos de reserva y pago | `types/user.ts` | `5c46f0b` |

### Web Netlify (`club-website`, deploy manual)

| Cambio | Commit |
|---|---|
| "Solicitud enviada" en vez de "Reserva confirmada" | `a7bc165` |
| 409 / 403 con mensaje útil + `message` antes que `error` | `a7bc165` |

### Verificación en producción (2026-11-30)

- `e2e-reservas-prod.js` → **20/20 verde** contra `clubsincronica-backend.onrender.com`:
  alta `pending`, precio desde la DB, `403` al invitado que intenta aprobar,
  `409` al confirmar sin aprobar, aprobación con checkout real de MP,
  confirmación idempotente, `current_participants` +1 / -1, guard de cupos.
- `e2e-panel-reservas.js` → **13/13 verde** en la web desplegada:
  el panel lista las reservas reales, sin los mocks (2/5/18), y el botón
  Aprobar genera el link de MercadoPago.
- `e2e-web-reserva.js` → **9/9 verde**: la reserva hecha desde el sitio de
  Netlify llega al backend con `event_id` correcto, `pending` y el precio
  del evento.
- `e2e-guest-pago.js` → **10/10 verde** en la app: "Inscribirse" deja la
  reserva `pending`, el banner "Reserva aprobada · falta el pago" aparece
  y "Completar pago" abre el checkout de MercadoPago.
- Backend: `npm test` → 16 suites / 183 tests; el único suite rojo es
  `socket.test.ts`, **preexistente** (falla igual en `origin/master`).

### Configuración hecha por MCP (2026-11-30, segunda tanda)

**Render** (MCP oficial, vía API key `rnd_…`): service `srv-d5qf9ma4d50c738eclg0`
(`clubsincronica-backend`), workspace `tea-d5qekhmr433s7381kldg`.

| Env var | Valor | Estado |
|---|---|---|
| `SMTP_HOST` | `smtp.gmail.com` | cargada |
| `SMTP_PORT` | `465` | cargada (**pero el egress SMTP está bloqueado**, ver abajo) |
| `SMTP_USER` | `clubsincronica@gmail.com` | cargada |
| `SMTP_PASS` | *(contraseña de aplicación)* | cargada |
| `EMAIL_FROM` | `Club Sincrónica <clubsincronica@gmail.com>` | cargada |
| `APP_WEB_URL` | `https://clubsincronica-beta-testing.expo.app` | cargada |
| `COMMISSION_RATE` | `0.03` | cargada |
| `MERCADOPAGO_REDIRECT_URI` | `https://clubsincronica-backend.onrender.com/api/oauth/mp/callback` | cargada |
| `MERCADOPAGO_SUCCESS_REDIRECT` | `https://clubsincronica-beta-testing.expo.app/mp-connected` | cargada |

**MercadoPago** (MCP oficial, OAuth): app `6012549352137566` *Club Sincronica*
(Checkout API / payments). Webhook registrado por MCP — **antes no había
ninguno configurado**:

```
https://clubsincronica-backend.onrender.com/api/webhooks/mercadopago
topics: payment, order
```

### El problema real del correo: Render Free bloquea el egress SMTP

Con las credenciales cargadas, `GET /health` pasó a
`{"email":{"configured":true}}`, pero **los correos no salían**: los logs de
Render mostraban `[email] error al enviar: Connection timeout` (2 minutos por
intento). No era la contraseña ni el puerto:

> **Render — plan Free:** "Free web services can't send outbound network
> traffic on ports `25`, `465`, or `587`, commonly used for SMTP."

Por eso el plan de envío es **Gmail API** (sólo HTTPS, mismo remitente
`clubsincronica@gmail.com`), con el SMTP como plan B por si el servicio pasa a
un plan pago. La app usa la API cuando hay `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET` y `GOOGLE_REFRESH_TOKEN`; si no están, cae al SMTP.

### Correo resuelto: la Gmail API ya está habilitada y los correos salen

Mati autorizó el scope `gmail.send` de `clubsincronica@gmail.com` y habilitó
la *Gmail API* en el proyecto de Google Cloud `1053994158901`. El
`refresh_token` quedó cargado en Render (`GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`) y el servicio reporta:

```
GET /health → {"status":"ok","email":{"configured":true,"transport":"gmail-api"}}
```

Verificado en producción (logs de Render + E2E real):

```
[gmail] enviado a matias.cazeaux@gmail.com: "Nueva reserva para aprobar · …"
[gmail] enviado a matias.cazeaux@gmail.com: "Reserva confirmada · …"
[gmail] enviado a matias.cazeaux@gmail.com: "Reserva aprobada · …"
```

Cuerpo real del correo (verificado interceptando el `raw` que se manda a la
API), con la firma pedida:

```
Hola,

Este es un envío de prueba para verificar la firma.

---
Equipo de Club Sincrónica
Ozzy
```

Además, el SMTP tiene un **circuit breaker**: si el puerto está bloqueado, la
primera falla y las siguientes responden al instante (antes cada request
esperaba el timeout).

### Pendiente (Mati)

1. **Callback de MercadoPago**: en el panel de MP (App ID `6012549352137566`)
   la *Redirect URL* tiene que coincidir **exactamente** con
   `https://clubsincronica-backend.onrender.com/api/oauth/mp/callback`
   (ya está seteada en Render como `MERCADOPAGO_REDIRECT_URI`).
2. **Webhook secret**: el secret que muestra el panel de MP (empieza con
   `7703444…`, completo sólo en el panel) tiene que coincidir con
   `MERCADOPAGO_WEBHOOK_SECRET` de Render. Render no devuelve el valor de una
   env var por API, así que hay que copiarlo del panel. El helper
   `set-webhook-secret.js` (en el directorio de trabajo) lo carga y dispara el
   deploy sin mostrar el valor.
3. **Probar el webhook real**: pagar una preferencia de prueba y ver la reserva
   en `confirmed`/`paid` sin confirmar a mano. Ya hay una preparada
   (`reserva #26`, evento `#32`, $1.500) con su link de MP.

### Bugs que salió el webhook (corregidos en `8f2194c`)

- La transacción guardaba el id de la **preferencia**, pero el webhook buscaba
  la reserva por el id del **pago**: nunca encontraba nada y ningún pago
  confirmaba una reserva. Ahora se resuelve por `external_reference`
  (`reservation:<id>`) y, como plan B, por la transacción usando ambos ids.
- El pago se leía con el token de la app, pero la preferencia se crea con el
  token del **proveedor** (marketplace): ahora se prueba el de la app y luego
  los de los proveedores conectados.
- Una firma manipulada tumbaba el endpoint con 500 (`timingSafeEqual` con
  buffers de distinta longitud): ahora responde 400.

### El webhook de la app de MP apuntaba a Railway (muerto) — RESUELTO

El historial de notificaciones de MP mostró **1 notificación con 404**:
MercadoPago entregaba el aviso del pago a
`https://rork-short-club-sincr-nica-community-production.up.railway.app/api/webhooks/mercadopago`,
que responde `{"status":"error","code":404,"message":"Application not found"}`.
O sea: la app de MP (`6012549352137566`) tenía el webhook apuntando al
dominio viejo, así que **nunca llegaba a Render** (los logs de Render no
tenían ni una notificación).

Dos arreglos:

1. **En el panel de MP** (Mati): *Webhooks → Configurar notificaciones*, con
   la URL de producción y la de test apuntando a
   `https://clubsincronica-backend.onrender.com/api/webhooks/mercadopago` y los
   topics `payment` / `order`.
2. **En el código** (`2a6d91e`): cada preferencia se crea con
   `notification_url` = nuestro webhook (`MERCADOPAGO_WEBHOOK_URL`, o
   derivado de `API_BASE_URL`). La doc oficial dice que la URL de la
   preferencia tiene **precedencia** sobre la de la app, así que el aviso
   llega siempre a `/api/webhooks/mercadopago`.

### El formato real de las notificaciones (dos flavors)

MP manda **el mismo evento dos veces**:

| Formato | Query | Firma |
|---|---|---|
| Webhooks | `?data.id=<id>&type=<topic>` | sí (HMAC con `x-signature` + `x-request-id`) |
| IPN (legacy) | `?id=<id>&topic=<topic>` | no se puede validar con el secret de webhooks |

- El `data.id` del **query** es el valor con el que MP calcula la firma
  (`id:<data.id>;request-id:<x-request-id>;ts:<ts>;`). El body sólo trae
  `data.id` y **nada de `status` ni `external_reference`**: eso hay que
  leerlo de la API de MP.
- El código ahora lee el id del query primero (`4cd5d42`) y acepta el aviso
  IPN sin firma, pero **sin confiar en su contenido**: el pago se lee de la
  API y sólo se confirma si el pago está en nuestra tabla `transactions`
  (`667e806`). Antes el IPN devolvía 400 y MP reintentaba cada 15 minutos.

### E2E real en producción (2026-11-30 23:14 UTC)

Marta pagó su reserva #9 ($200) y **todo el flujo funcionó solo**:

```
POST /api/webhooks/mercadopago?data.id=192582440388&type=payment   → firma OK
[gmail] enviado a marta.delallosa@gmail.com: "Reserva confirmada · Evento"
[webhook] reservation 9 confirmed via MercadoPago payment 192582440388
[webhook] reservation 9 already confirmed        ← reenvío idempotente
```

El pago (`192582440388`): $200 ARS, `approved`/`accredited`,
`external_reference: reservation:9`, payer `marta.delallosa@gmail.com`.
La reserva quedó `confirmed`/`paid` sin que nadie la confirmara a mano.

### Pendiente (Mati)

1. ~~Callback de MercadoPago~~ → ya está seteado en Render
   (`MERCADOPAGO_REDIRECT_URI`); falta que en el panel de MP la *Redirect URL*
   de la app sea exactamente
   `https://clubsincronica-backend.onrender.com/api/oauth/mp/callback`.
2. ~~Webhook secret~~ → cargado y **verificado** (la firma de MP validó).
3. ~~Probar el webhook real~~ → **hecho** (ver arriba).

