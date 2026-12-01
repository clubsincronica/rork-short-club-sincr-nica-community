# Checkout unificado (eventos · servicios · productos · alojamiento)

**Fecha:** 2026-12-01
**Estado:** implementado
**Alcance:** backend (`feature/unified-checkout` → rama que despliega Render) + front (`add/react-18`)

---

## 1. Problema

La app tenía **cuatro carritos/checkouts distintos y sólo uno real**:

| Pantalla | Estado | Dónde creaba la compra |
|---|---|---|
| `app/payment.tsx` | **simulado** (datos hardcodeados, tarjetas 4242/5555, "Pago Exitoso" con `Alert`) | nada |
| `app/checkout.tsx` | checkout de **comida** (borrado en la limpieza del sector) | nada |
| `app/cart.tsx` | carrito de **comida** (borrado) | nada |
| `hooks/calendar-store.ts` | **real** | `POST /api/reservations` → MercadoPago → email |

Consecuencias:

- `product-detail.tsx` ("Comprar Ahora") y `lodging-detail.tsx` ("Ver Carrito") empujan a `/payment`, que **no cobra nada**.
- `lodging-detail.tsx` fabricaba un `lodgingEvent` local y lo metía al carrito de reservas: `addToCart` busca el evento por id, no lo encuentra y **corta en silencio** (`return`). El flujo de alojamiento estaba roto de punta a punta.
- `ServiceReservationModal` creaba un **evento falso** por cada turno de servicio (con `providerId` del proveedor, pero el backend usa `req.user.userId`) y luego empujaba a `/payment`.
- El backend sólo tiene checkout real para **reservas**, y `reservations` no tiene columna para alojamiento.

## 2. Decisión

**Un único checkout = la tabla `reservations`.**

No se crea una tabla nueva de "orders": `reservations` ya tiene el flujo completo
(`pending → approved → confirmed`, cobro MercadoPago con `marketplace_fee`, email
transaccional, notificaciones in-app, guard de cupos y webhook idempotente).
Lo que falta es **generalizar el ítem** que se reserva.

### 2.1 Ítem genérico

`reservations` pasa a admitir cuatro tipos de ítem, con un *snapshot* genérico
para que el email, el panel del proveedor y la app no dependan de `events`:

| Tipo | Columna | Cantidad (`number_of_spots`) | Precio unitario |
|---|---|---|---|
| `event` | `event_id` | lugares | `events.price` |
| `service` | `service_id` | turnos | `services.price` |
| `product` | `product_id` | unidades | `products.price` |
| `lodging` | `lodging_id` | **noches** | `lodging.price_per_night` |

Columnas nuevas (migración `migrate:unified-checkout`):

- `lodging_id INTEGER REFERENCES lodging(id) ON DELETE SET NULL`
- `item_type TEXT` — `event | service | product | lodging`
- `item_title TEXT` — snapshot del título al momento de comprar
- `item_date DATE` / `item_end_date DATE` — fecha del servicio / check-in / check-out
- `item_time TEXT` — hora del turno o del evento
- `item_location TEXT` — dónde se entrega / ocurre
- `unit_price DECIMAL(10,2)` — precio unitario real (el total es `unit_price × cantidad`)

Las consultas (`getReservationById`, `getReservationsByUserId`,
`getReservationsByProviderId`) devuelven además `item_title`, `item_date`,
`item_time`, `item_location` resueltos con `COALESCE(snapshot, JOIN a events/services/products/lodging)`,
así que las reservas viejas (sin snapshot) siguen mostrando su info.

### 2.2 Precio y proveedor: siempre desde la base

El cliente **nunca** manda el precio ni el proveedor (ya era así para eventos):

- El precio sale de `events.price` / `services.price` / `products.price` / `lodging.price_per_night`.
- El proveedor sale del dueño del ítem: `events.provider_id`, `services.provider_id`,
  `products.provider_id`, `lodging.host_id`.
- Si el cliente manda `providerId` y **no** coincide con el dueño real → `403`.
  (Se mantiene el contrato viejo de eventos.)

### 2.3 Reglas de negocio por tipo

- **Evento**: se mantiene el guard de cupos (`countHeldSpots` contra `max_participants`).
- **Servicio**: exige `scheduledDate` (el turno elegido) y `scheduledTime` opcional.
- **Producto**: valida stock. `in_stock = false` → `409`. Si `stock_count > 0`,
  no se puede pedir más del stock; si `stock_count = 0` con `in_stock = true`
  se interpreta como stock no controlado (datos históricos) y se permite.
  Al confirmar el pago se descuenta el stock.
- **Alojamiento**: exige `checkIn` y `checkOut`; las noches se calculan desde las
  fechas (no las manda el cliente) y validan `checkOut > checkIn` y
  `huéspedes <= max_guests`.

### 2.4 Flujo de estados (no cambia)

```
pending  → approved  → confirmed      (pagada por MercadoPago)
pending  → rejected | cancelled
```

- La reserva **nace `pending`**.
- El proveedor la aprueba desde "Administrar Reservas" → se genera la preferencia
  de MercadoPago y se manda el email con el link de pago.
- El comprador paga (desde el link del email o desde la app) → el webhook confirma
  la reserva y manda el email de confirmación.

`POST /api/reservations/:id/checkout/mercadopago` mantiene su comportamiento actual
(reutiliza la preferencia si ya existe, reenvía el email, es idempotente).

## 3. Backend

### 3.1 Archivos

- `backend/src/scripts/migrate-add-unified-checkout.ts` (nuevo) + `npm run migrate:unified-checkout`
- `backend/src/models/reservation.ts` — campos genéricos, INSERT, consultas con `COALESCE`, `decrementProductStock`
- `backend/src/models/database-sqljs.ts` — columnas nuevas en el `CREATE TABLE` de `reservations` (instalaciones nuevas)
- `backend/src/routes/reservations.ts` — `POST /` unificado (evento/servicio/producto/alojamiento), avisos y emails para todos los tipos
- `backend/src/routes/events.ts` — `GET /api/events/:id` (el front lo necesita para resolver el ítem)
- `backend/src/routes/webhooks.ts` — título/fecha genéricos + descuento de stock al confirmar
- `backend/src/middleware/validation.ts` — `providerId` pasa a ser opcional; validaciones de los ítems nuevos

### 3.2 Notificaciones

Las notificaciones y los emails usan los campos genéricos (`item_title`, `item_date`,
`item_time`, `item_location`) con fallback a los campos de evento, para que el
correo "Reserva confirmada · Lámpara Industrial" o "· Cabaña del Bosque" sea correcto.

## 4. Front

### 4.1 Una sola pantalla de checkout: `app/checkout.tsx`

`app/payment.tsx` (simulado) **se borra** y la ruta `payment` sale del `Stack` de
`app/_layout.tsx`. Todo el mundo entra a `/checkout`.

Modos de entrada (query params):

| Entrada | Origen |
|---|---|
| `?type=event&id=<id>&qty=<n>` | `event-detail.tsx` (RSVP) |
| `?type=service&id=<id>&date=<YYYY-MM-DD>&time=<HH:MM>` | `ServiceReservationModal` |
| `?type=product&id=<id>&qty=<n>` | `product-detail.tsx` ("Comprar Ahora") |
| `?type=lodging&id=<id>&checkIn=<fecha>&checkOut=<fecha>&guests=<n>` | `lodging-detail.tsx` |
| `?cart=events` | carrito de reservas del calendario |
| `?cart=products` | carrito de productos |

La pantalla resuelve el ítem contra la API (los precios mostrados son de la base;
el backend vuelve a derivarlos), muestra el resumen y **crea una reserva por ítem**
contra `POST /api/reservations`. Resultado:

- cada reserva queda `pending` y el proveedor recibe el aviso (email + in-app),
- el comprador ve el estado y el link de pago cuando el proveedor aprueba,
- el carrito se vacía al crear las reservas.

### 4.2 Cableado

- `app/product-detail.tsx`: "Comprar Ahora" → `/checkout?type=product`. "Agregar al carrito" sigue funcionando y ahora ofrece "Ir al checkout" (`?cart=products`).
- `app/lodging-detail.tsx`: **deja de fabricar el `lodgingEvent`** → `/checkout?type=lodging` con check-in, check-out y huéspedes.
- `components/ServiceReservationModal.tsx`: **deja de crear eventos falsos** → `/checkout?type=service` con la fecha y el turno elegidos.
- `app/calendar.tsx`: el "Pagar" del carrito de reservas navega a `/checkout?cart=events` (deja de crear reservas sin|link de pago). La tab "Reservas" suma el botón "Completar pago" para las reservas `approved`.
- `app/event-detail.tsx`: el RSVP navega a `/checkout?type=event` (deja de crear la reserva en paralelo). El botón "Completar pago" de una reserva ya aprobada se mantiene.

### 4.3 Stores

- `hooks/calendar-store.ts`: `mapReservation` / `mapProviderReservation` leen los campos genéricos; se agrega `createUnifiedReservation` para el checkout.
- `types/user.ts`: `Reservation` suma `itemType`, `itemTitle`, `itemDate`, `itemTime`, `itemLocation`.

## 5. Fuera de alcance

- No se desarrolla el sector **alimentación** (queda oculto hasta que exista una implementación real).
- No se toca la lógica de **cupos / double-booking** ni los tests que la protegen.
- El stock de productos no bloquea la compra cuando `stock_count = 0` (datos históricos): sólo se descuenta si hay stock contado.

## 6. Checklist

- [x] Migración `migrate:unified-checkout` idempotente + backfill de las reservas viejas.
- [x] `POST /api/reservations` acepta evento, servicio, producto y alojamiento con precio/proveedor de la base.
- [x] Emails y notificaciones usan los campos genéricos.
- [x] `GET /api/events/:id`.
- [x] `app/checkout.tsx` real; `app/payment.tsx` borrado.
- [x] Productos, servicios y alojamiento linkeados al checkout.
- [x] Tests de backend del POST unificado.
- [ ] Correr `npm run migrate:unified-checkout` en Render.
- [ ] Desplegar backend y web.
