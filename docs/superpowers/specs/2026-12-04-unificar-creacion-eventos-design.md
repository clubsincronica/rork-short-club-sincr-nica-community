# Unificar la creación de eventos + que los campos hagan algo (2026-12-04)

Pedido de Mati (2026-12-04): unificar `add-event` y `create-action` en un solo
camino, **mantener quirúrgicamente los campos que aportan** (recurrencia
"es muy útil, no la quiero perder"), y que **todo lo que quede en pantalla
funcione de verdad**. En el mismo mensaje报告a tres bugs:

1. El lápiz de edición aparece sobre eventos de otros (como Eu Larra sobre
   eventos de Mati) y al guardar da `403 Forbidden: You do not own this event`.
2. En el precio de `create-action` aparece el símbolo `$` a la izquierda **y**
   "EUR" a la derecha; en otros lugares aparece `€`.
3. "Massahesssss Shiatsu" no lo deja borrar desde el editor de tablero.

## Diagnóstico (verificado en prod + código)

### 1. El lápiz de edición: el front y el backend no coinciden

| Capa | Regla | Resultado |
|---|---|---|
| Front (`constants/club.ts` → `canManageEvent`) | dueño **o** cuenta del club (por **email** hardcodeado: `CLUB_ADMIN_EMAILS`) | Eu Larra (`eularra@gmail.com`, **role `user`** en la DB) ve el lápiz sobre los eventos de Mati |
| Backend (`routes/events.ts` PUT) | dueño **o** `role IN ('admin','superuser')` leído **de la DB** (`resolveCurrentRole`) | 403 al guardar |

La cuenta real de Eu Larra es `eularra@gmail.com` (user #20, **role `user`**);
`eu.larra@gmail.com` (user #3) es otra cuenta con `role superuser`. El front
decide por lista de emails, el backend por rol ⇒ el mismo usuario es "admin"
para uno y no para el otro.

**Decisión**: una sola regla, **la misma que valida el backend**
(`routes/events.ts` PUT/DELETE → `resolveCurrentRole`):

| Acción | Permitido a |
|---|---|
| Ver la agenda | todos |
| Crear (`+`) | cuentas del club (`CLUB_ADMIN_EMAILS`) o `isServiceProvider` |
| **Editar (lápiz)** | **dueño** o `role admin/superuser` **en la DB** |
| **Borrar (papelera)** | **dueño** o `role admin/superuser` **en la DB** |

La lista de **emails** (`CLUB_ADMIN_EMAILS`) queda sólo para **crear**. Con
esta regla el lápiz **nunca** puede llevar a un 403: si aparece, el backend
acepta.

La pestaña "Mis Eventos Creados" muestra **sólo los propios** eventos (el
nombre de la pestaña dice exactamente eso; antes metía los del club según la
lista de emails).

### 2. Moneda

`create-action.tsx` pone `$` (icono) + "EUR" (sufijo) en el mismo campo, y en
la pantalla de revisión `€${price}`. `add-service.tsx` usa `placeholder="€45"`.
`event-detail.tsx` manda `currency: 'EUR'` a Mercado Pago. La app ya tiene
`constants/currency.ts` con `formatPrice` (ARS).

**Decisión**: todo en ARS. El sufijo del input pasa a "ARS" (el icono `$` se
mantiene); la revisión usa `formatPrice`; el placeholder de `add-service` a
"$45"; la preferencia de Mercado Pago a `ARS`.

### 3. Borrar desde el editor de tablero

`create-action.tsx` **no tiene botón de eliminar**: en modo edición sólo se
puede guardar. Desde la card de Mi Tablero sí se borra (papelera por card,
tanda 4). Mati no lograba borrar el servicio desde el editor.

**Decisión**: agregar "Eliminar" en el paso de confirmación de `create-action`
cuando se está editando, con confirmación y el DELETE real por tipo.

### 4. Los 12 campos que se perdían en silencio

`events` en prod tiene: `provider_id, title, description, category, start_time,
end_time, date, location, is_online, max_participants, current_participants,
price, image, tags, status, latitude, longitude, meeting_point,
include_location_in_email`. **No tiene** columnas para recurrencia, permisos,
estado activo, aprobación ni cancelación.

| Campo | Dónde | ¿Se guarda? | Decisión |
|---|---|---|---|
| `isRecurring` + `recurringStartDate` + `recurringEndDate` + `selectedDays` | `create-action` | ❌ no hay columna | **SE IMPLEMENTA** (Mati lo quiere) |
| `permissions` (6 acciones) | `create-action` (bloque común) | ⚠️ sólo **servicios** tienen columna (`services.permissions`) | **Sólo se muestra para servicios** |
| `isActive` ("Estado Activo") | `create-action` (bloque común) | ⚠️ sólo **servicios** (`services.is_active`) | **Sólo se muestra para servicios** |
| `requiresApproval` | `add-event` | ❌ | **Se elimina** (no hay semántica en el flujo de reservas) |
| `allowCancellation` | `add-event` | ❌ | **Se elimina** |
| `cancellationHours` | `add-event` | ❌ | **Se elimina** |
| `tags` | `add-event` | ✅ | **Se porta** a `create-action` |
| `meetingPoint` | `add-event` | ✅ | **Se porta** |
| `includeLocationInEmail` | `add-event` | ✅ | **Se porta** |

`permissions` e `isActive` no se borran del código: el bloque se muestra
**únicamente** para `type === 'service'`, que es donde el backend los persiste
(`schema-migrations.ts`: `services.permissions`, `services.is_active`).
Eventos, productos y alojamiento no los tienen ⇒ no se prometen.

`requiresApproval` / `allowCancellation` / `cancellationHours` sí se van: para
que funcionen de verdad habría que tocar el **flujo de reservas** (aprobar /
cancelar con plazo), que es el guard de double-booking y no se toca sin diseño
propio. Quedan documentadas acá para el día que se quiera hacer bien.

## Diseño de la recurrencia (materializada)

**Un evento recurrente = N filas**, una por fecha, cada una con su `date`.
Motivo: la app ya reserva, cobra y agenda **por evento con fecha**
(`reservations.event_id`); con una sola fila "serie" la reserva no sabría qué
fecha es. Materializar deja que agenda, reservas, checkout y tablero funcionen
sin tocar nada más.

Columnas nuevas (idempotentes, aplicadas al arrancar el backend):

```sql
ALTER TABLE events ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN DEFAULT false
ALTER TABLE events ADD COLUMN IF NOT EXISTS recurring_start_date TEXT
ALTER TABLE events ADD COLUMN IF NOT EXISTS recurring_end_date TEXT
ALTER TABLE events ADD COLUMN IF NOT EXISTS days_of_week TEXT       -- JSON [1,3]
ALTER TABLE events ADD COLUMN IF NOT EXISTS parent_event_id INTEGER
```

- La **primera ocurrencia** es la raíz de la serie (`parent_event_id = NULL`).
  Las demás apuntan a la raíz (`parent_event_id = <id raíz>`).
- Todas las filas de la serie llevan `is_recurring`, `recurring_start_date`,
  `recurring_end_date` y `days_of_week` (JSON con 0-6, **0 = domingo**, igual
  que `services.schedule.dayOfWeek`).
- `PUT` sobre la raíz actualiza **toda la serie**; si cambian las fechas o los
  días, la serie se **re-materializa** (se borran las hijas y se recrean).
- `DELETE` de la raíz borra **toda la serie**.
- Mi Tablero muestra **una sola card** por serie (la raíz) con el label
  "Recurrente · N fechas".
- Tope de seguridad: 200 ocurrencias por serie.

## Un solo camino para crear eventos

- `app/calendar.tsx` (botón "+"): `router.push('/add-event')` →
  `router.push('/create-action?type=event')`.
- `app/create-action.tsx`: acepta `?type=event|service|product|lodging` y
  arranca en el **paso 2** con ese tipo (hoy `params.itemType` sólo se usa en
  modo edición).
- `app/add-event.tsx`: **se elimina** (sus 3 campos que sí se guardan se portan
  antes). Con esto desaparecen de la app los 3 campos muertos de la tabla
  anterior.

## Plan de implementación

0. **Extras que pidieron Mati durante la tanda** (Van incluidos):
   - **Selector de hora táctil** (2026-12-04): la hora ya **no se tipea**.
     `components/TimeField.tsx` + `components/TimePickerModal.tsx` (ruedas de
     horas y minutos, custom como `DatePickerModal`, sin módulo nativo nuevo
     ⇒ no obliga a rehacer el APK). Se aplica al inicio/fin de los eventos y
     al rango de los horarios de servicio (antes `HH:MM-HH:MM` escrito a
     mano, que dejaba pasar `10:00-2:00`, `25:00-26:00` o `10.00-12.00` y
     el error se veía recién al final). Ahora: se elige con las ruedas, el
     error de "fin antes que inicio" se ve **debajo del campo**, y se detectan
     solapamientos entre horarios al agregarlos.
   - **Calculadora de comisiones** (2026-12-04): junto al campo de precio y
     en el paso de revisión, un cuadro con el desglose: precio ⇒ comisión de
     la app (2%) ⇒ comisión de Mercado Pago (4%) ⇒ **lo que queda**. Cada
     porcentaje explica **de qué deviene**. La comisión de la app se **lee del
     backend** (`GET /api/settings/commission`, público) porque el admin la
     puede cambiar: mostrar un número fijo mentiría.
   - **Botón "Eliminar" en el editor** (2026-12-04): `create-action` en modo
     edición no tenía forma de borrar ("no lo deja borrar desde el editor").
     Ahora hay un botón con confirmación; en un evento recurrente borra la
     serie completa.

1. **Backend** (`master`):
   - `db/schema-migrations.ts`: `EVENTS_SCHEMA_COLUMNS` + `ensureEventsSchema()`
     (aplicada en `initializeDatabase()`) + `scripts/migrate-add-event-recurrence.ts`.
   - `models/database-sqljs.ts`: `createEvent` (materializa la serie),
     `updateEvent` (actualiza/re-materializa la serie), `getEvents`/
     `getEventById`/`getEventsByProvider` (devuelven los campos nuevos),
     `deleteEvent` (borra la serie completa).
   - `routes/events.ts`: sin cambios de contrato (el body ya pasa entero), pero
     el DELETE de una raíz borra la serie.
   - `routes/settings.ts`: `GET /api/settings/commission` (público) para el
     calculador de comisiones.
   - Tests: `__tests__/event-recurrence.test.ts`,
     `__tests__/settings-commission.test.ts`.
2. **Front** (`add/react-18`):
   - `types/user.ts`: `CalendarEvent` + `isRecurring`, `recurringStartDate`,
     `recurringEndDate`, `daysOfWeek`, `parentEventId`.
   - `hooks/calendar-store.ts`: `mapApiEvent` + `addEvent`/`updateEvent` reenvían
     los campos.
   - `app/create-action.tsx`: `?type=`, bloque de permisos/estado sólo para
     servicios, precio en ARS, tags + punto de encuentro + incluir ubicación,
     botón "Eliminar" en edición, días de recurrencia en 0-6, **horas con
     selector táctil** y **calculadora de comisiones**.
   - `app/calendar.tsx`: "+" → `create-action?type=event`; lápiz y papelera
     con la regla del backend (dueño o rol admin de la DB).
   - `app/mi-tablero.tsx`: agrupar la serie en una card; el editor abre la
     raíz de la serie.
   - `constants/club.ts`: `isEventOwner` + `hasAdminRole`; `canManageEvent` con
     la regla del backend.
   - `constants/commissions.ts` + `components/CommissionBreakdown.tsx`:
     calculadora de comisiones.
   - `components/TimeField.tsx` + `components/TimePickerModal.tsx`: selector de
     hora (una hora y un rango).
   - `app/event-detail.tsx`: `currency: 'ARS'`.
   - `app/add-service.tsx`: placeholder "$45".
   - `app/add-event.tsx`: **eliminado** (se unificó con `create-action`).
3. **Gates**: `tsc --noEmit` contra baseline, `npm run build` del backend,
   tests del backend, `sweep`/`audit-iconos`/`audit-fundidos`, E2E en prod.

## Riesgos

- Materializar filas: un rango largo puede generar muchas filas ⇒ tope de 200.
- Editar una serie actualiza N filas ⇒ `UPDATE ... WHERE id = root OR
  parent_event_id = root`.
- El `id` numérico de la API vs string de la ruta: comparar siempre con
  `String(...)` (DNR 3).
- No tocar los tests de reservas/overlap (guard de double-booking).
