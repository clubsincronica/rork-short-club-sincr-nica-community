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

- [ ] `GET /api/reservations/provider/:userId` devuelve las reservas reales (incluida la de Netlify).
- [ ] *Servicios → Administrar Reservas* muestra la lista real, sin mocks.
- [ ] Crear una reserva deja `status=pending`, `payment_status=pending`.
- [ ] El proveedor puede aprobar → genera checkout MP.
- [ ] Evento gratis: aprobar → `confirmed` + `current_participants++` + email.
- [ ] Webhook MP aprobado → `confirmed` + `paid` + `current_participants++` + email.
- [ ] Cancelar una confirmada → `current_participants--`.
- [ ] Reservar sin cupo → **409**.
- [ ] El flotante del OnTodayBoard abre el detail sin `Algo salió mal`.
- [ ] La web de Netlify no dice "confirmada" si solo está pendiente.
