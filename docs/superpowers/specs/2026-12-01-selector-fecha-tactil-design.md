# Selector de fecha táctil + formato argentino (DD/MM/AAAA)

**Fecha:** 2026-12-01
**Estado:** implementado
**Alcance:** front (`add/react-18`)

---

## 1. Problema

La app pedía las fechas con `TextInput` y validación por regex:

| Pantalla | Campo | Formato pedido | Problema |
|---|---|---|---|
| `add-event.tsx` | Fecha | `YYYY-MM-DD` | Formato inglés en una app argentina |
| `add-service.tsx` | Fecha del Evento | `DD/MM/YYYY` | Sin validación (acepta `31/02`) |
| `create-action.tsx` | 5 campos (`eventDate`, `recurringStartDate`, `recurringEndDate`, `startDate`, `endDate`) | `DD/MM/AAAA` | 5 validaciones por regex |
| `calendar.tsx` | Fecha (modal de evento) | `YYYY-MM-DD` | Formato inglés |
| `lodging-detail.tsx` | Check-in / Check-out | calendario inline | Duplicado, no reutilizable |

Además, cada pantalla hacía su propia conversión a mano (`split('/')`,
`split('-')`) y las pantallas de lectura mostraban el ISO crudo
(`2026-02-22`) o usaban `toLocaleDateString('es-ES')`.

### 1.1 El bug de fondo: parseo UTC

`new Date('2026-02-22')` se parsea como **UTC midnight**. En Argentina
(UTC-3) ese instante es el 21/02 a las 21:00, así que:

- `toLocaleDateString` muestra el día anterior.
- `toISOString().split('T')[0]` puede devolver el día siguiente.
- Comparar fechas "a mano" mezcla zonas.

Este bug estaba presente en `services-store.tsx` (generación de slots de
servicio) y en `ServiceReservationModal.tsx` (tarjetas de días disponibles).

## 2. Decisión

**Dos piezas, una regla.**

1. `components/DatePickerModal.tsx` — el calendario táctil (modal, no librería).
2. `components/DateField.tsx` — el campo que lo usa: muestra `DD/MM/AAAA`
   y emite **siempre** ISO (`YYYY-MM-DD`).

Y una regla transversal en `utils/date.ts`:

> La base guarda ISO (`YYYY-MM-DD`). La persona ve `DD/MM/AAAA`.
> Ningún `new Date('YYYY-MM-DD')`: el ISO se parte con `split('-')` y los
> `Date` se construyen con hora local.

### 2.1 Por qué modal custom y no `@react-native-community/datetimepicker`

Decisión explícita del usuario. Además el picker nativo no resuelve el
rango (check-in / check-out) del alojamiento, que es el caso más complejo
de la app.

### 2.2 `DatePickerModal`

- Modo `single` (un día) y `range` (check-in → check-out).
- Grilla de 7 columnas con la semana arrancando el **lunes** (como en
  Argentina).
- Navegación de mes con `‹` / `›`.
- Días pasados deshabilitados (`disablePast`, por defecto `true`).
- En modo rango, el primer toque define el check-in y el segundo el
  check-out; si se toca un día anterior, reinicia el rango.
- Indicadores de check-in / noches / check-out en el header.
- Accesibilidad: `accessibilityRole="button"`, `accessibilityState`,
  `accessibilityLabel` con la fecha completa ("15 de enero de 2026").

### 2.3 `DateField`

- Es un botón, no un input: **no se puede escribir una fecha mal**.
- Muestra `DD/MM/AAAA` (o `DD/MM/AAAA` en gris como placeholder).
- Icono de calendario a la izquierda, `X` para limpiar a la derecha.
- Prop `error` (borde rojo) y `helper` (texto de ayuda).
- Emite ISO siempre.

### 2.4 `utils/date.ts`

| Helper | Devuelve |
|---|---|
| `toIsoDate(date: Date)` | `YYYY-MM-DD` (hora local) |
| `dateFromIso(value)` | `Date` local (medianoche local) o `null` |
| `arToIso(value)` | ISO o `null` (rechaza `31/02/2026`) |
| `formatDateAR(value)` | `22/02/2026` |
| `formatDateLongAR(value)` | `22 de febrero de 2026` |
| `formatDateFullAR(value)` | `jueves, 15 de enero de 2026` |
| `formatDateWeekdayAR(value)` | `jue 15/01/2026` |
| `nightsBetween(checkIn, checkOut)` | número de noches |
| `isValidDate(value)` | booleano |
| `MONTHS_ES`, `WEEKDAYS_ES` | nombres en español |

`arToIso` valida que la fecha **exista** (rechaza `31/02/2026` y
`29/02/2025`, acepta `29/02/2024`).

## 3. Qué se eliminó

- Las conversiones manuales `split('/')` + `padStart` en `add-service.tsx`
  y `create-action.tsx`.
- Las validaciones por regex `/^\d{2}\/\d{2}\/\d{4}$/` de `create-action.tsx`.
- El calendario inline de `lodging-detail.tsx` (~110 líneas de JSX + ~130 de
  estilos): ahora usa `DatePickerModal` en modo `range`.
- `formatDateForDisplay` de `create-action.tsx` (el estado pasa a ser ISO).

## 4. Bug de fondo corregido

`create-action.tsx` guardaba las fechas de servicio en `DD/MM/AAAA`, pero
`hooks/services-store.tsx` las espera en `YYYY-MM-DD` (está tipado así en la
interfaz `Service`). El servicio se creaba con fechas que el store no
entendía, así que **no se generaban los slots de reserva**.

Ahora el estado es siempre ISO y el store lo consume sin conversiones.

## 5. Verificación

- `npx tsc --noEmit`: 186 errores totales, **idéntico al baseline** (0 nuevos).
- `scripts/test-date-utils.ts`: 24 casos que blindan el parseo y los formatos
  (incluye el caso límite "un ISO no debe correr de día").
  ```bash
  npx tsx scripts/test-date-utils.ts
  ```
- E2E en prod (`clubsincronica-backend.onrender.com`), con el token de
  Mati (user 2):
  - `POST /api/reservations` con `productId` → 201, `itemType: "product"`.
  - `POST /api/reservations` con `serviceId` + `scheduledDate` → 201,
    `itemType: "service"`.
  - `POST /api/reservations` con `eventId` → 201, `itemType: "event"`.
  - `POST /api/reservations/:id/checkout/mercadopago` → `init_point` +
    `app_fee` = 3% del total (150 → 4.5; 50 → 1.5).
  - Emails transaccionales enviados (`[gmail] enviado a ...` en los logs de
    Render): "Nueva reserva para aprobar · …" y "Reserva aprobada · …".

## 6. Lo que sigue pendiente

- **Alojamiento sin datos en prod**: `GET /api/lodging` → `[]`, así que el
  flujo de alojamiento no se puede probar end-to-end hasta que haya
  listings.
- La tabla `services` no tiene columnas de agenda (`start_date`,
  `end_date`, `schedule`): el backend las ignora. El front las maneja en el
  store, pero no se persisten.
