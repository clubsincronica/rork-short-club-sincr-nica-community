# Spec — Fotos persistentes + Punto de encuentro en email + quitar mocks

Fecha: 2026-11-30
Estado: en ejecución
Sigue a: `2026-11-28-wiring-backend-real.md` (fase 1: auth + calendario + reservas)

## Pedidos de Mati

1. **Foto a un evento o un producto** que *persista* y llegue a la página de Netlify.
2. **Google Maps**: que en los eventos se pueda configurar si la ubicación llega
   como parte del email de confirmación, como **punto de encuentro: mapa o dirección**.
3. **Auditoría**: que no queden mocks ni funcionalidades sin desarrollar.

Decisiones tomadas (2026-11-30):

| Pregunta | Decisión |
|---|---|
| Dónde hostear las fotos | **En la base de datos**, sin terceros |
| Mapa en el email | Mati **tiene API key** de Google → imagen estática embebida + link |
| Alcance de los mocks | **Conectar lo que existe** y ocultar lo que no tiene backend |

---

## Estado real verificado (auditoría 2026-11-30)

### Lo que ya funciona y no hay que tocar

- Columnas `events.image` (TEXT) y `products.images` (TEXT/JSON) **ya existen**.
- `calendar-store.addEvent/updateEvent` **ya envían** `image`.
- `GET /api/services`, `/api/lodging`, `/api/products` **ya devuelven datos reales**
  (1 servicio, 1 producto) y ya hay stores: `services-store`, `lodging-store`,
  `products-store`.
- `GET /api/conversations/user/:id` **ya devuelve conversaciones reales**.
- La **web Netlify ya renderiza `event.image`** (`EventCard.tsx`, `events/[id]`)
  con fallback a gradiente, y ya consume `GET /api/events` en vivo (force-dynamic).
  → la foto llega a Netlify **sin redeploy**, porque la web hace fetch en runtime.
- `expo-image-picker` instalado + permisos iOS en `app.json`.
- Geocoding con **Nominatim (gratis, sin key)** ya usado en
  `backend/src/scripts/geocode-and-update-users.ts`.

### Bugs / mocks encontrados

| Dónde | Problema |
|---|---|
| `app/event-detail.tsx:143,389` | Lee `event.images` (array) pero el backend manda `image` (string) → **la foto nunca se ve en el detalle de la app** |
| `app/add-event.tsx` | Sin picker de foto (sólo el icono `Image`) |
| `app/create-action.tsx:76,166` | `images: string[]` inicializado en `[]` y **nunca se llena** |
| `app/(tabs)/discover.tsx:14,46,66,82` | Filtra sobre `mockServices/Lodging/FoodProviders` que son **`[]`** → secciones siempre vacías |
| `app/(tabs)/messages.tsx:19,112-133` | `mockConversations = []` + 3 mensajes hardcodeados, **cero fetch** |
| `app/(tabs)/profile.tsx:106-117` | Foto de perfil: guarda `uri` **local del device**, no persiste |
| `app/restaurant/[id].tsx`, `app/menu-item/[id].tsx` | Buscan en mocks vacíos → detalle siempre vacío |
| `app/(tabs)/services.tsx:93-108,254` | Carrito, notificaciones y follow-ups **hardcodeados** |
| `app/payment.tsx:92-141` | `handlePayment` = `Alert.alert('¡Pago Exitoso!')`, sin backend |
| `backend/src/server.ts:84` | `express.json()` sin `limit` → default **100kb**, un base64 no pasa |
| `backend/src/routes/messages.ts` | Montado en `/api`, **no** en `/api/messages` |

---

## Fase A — Fotos que persisten

### Diseño

La foto se guarda como **data-URI en la propia columna** (Postgres persiste en
Render Free; el disco no). Para que `GET /api/events` no devuelva todos los
binarios, la serialización la reemplaza por una URL pública, y un endpoint la sirve.

```
app (expo-image-picker, quality 0.5)
  → POST /api/events { image: "data:image/jpeg;base64,…" }
  → events.image = data-URI            ← persiste en Postgres
GET /api/events  → image: "https://…/api/events/12/image"   ← payload liviano
GET /api/events/12/image → binario + Content-Type + Cache-Control
web Netlify      → safeImageUrl acepta http(s)  → ✅ sin cambios
```

### Cambios backend

1. `server.ts:84` → `express.json({ limit: '12mb' })`. El rate limit de `/api`
   ya existe; sin esto ningún base64 pasa.
2. `services/serialization.ts` (nuevo) o helper en `database-sqljs.ts`:
   `publicImageUrl(kind, id, value)` — si `value` empieza con `data:` devuelve
   `${API_BASE}/api/${kind}/${id}/image`, si no lo devuelve tal cual.
3. `routes/events.ts` → `GET /:id/image`: lee `events.image`, si es data-URI
   la sirve, si es http(s) hace redirect. Si no hay imagen → 404.
4. `routes/products.ts` → `GET /:id/image/:index` (mismo criterio, array).
5. `getEvents` / `getProducts` aplican `publicImageUrl` al serializar.
6. Validación: sólo `data:image/(jpeg|png|webp);base64,` y máximo ~4MB decodificado.

### Cambios app

1. `app/add-event.tsx` — picker de foto (16:9, `quality: 0.5`) → `eventData.image`.
2. `app/create-action.tsx` — picker para `actionData.images[0]`.
3. **Fix** `app/event-detail.tsx` — `event.images` → `[event.image]` cuando exista.
4. Foto de perfil (`profile.tsx`) — subir al backend en vez de guardar el `uri` local.

### Fuera de alcance de la Fase A

- Fotos de servicios/alojamiento (`services.images`, `lodging.images`): mismo
  mecanismo, se hará si Mati lo pide (los formularios ya existen).
- Hosting externo (Cloudinary/S3): descartado por decisión de Mati.

---

## Fase B — Punto de encuentro + Google Maps en el email

### Diseño

```
add-event.tsx  [✓] Incluir ubicación en el email   (default: sí)
               Punto de encuentro: "frente a la puerta del parque"
               Ubicación: "Av. Corrientes 1234, CABA"
                    ↓  Nominatim (gratis) → lat/lng
events: latitude, longitude, meeting_point, include_location_in_email

email de confirmación:
   Dónde:        Av. Corrientes 1234, CABA
   Punto de encuentro: frente a la puerta del parque
   [imagen estática del mapa]  ← Static Maps API (key de Mati)
   [Ver en el mapa →]
```

### Cambios backend

1. **Migración** `backend/src/scripts/migrate-add-meeting-point.ts`
   (regla dura: schema change → script en `src/scripts/`, nunca a mano):
   ```sql
   ALTER TABLE events ADD COLUMN IF NOT EXISTS latitude DECIMAL(10,7);
   ALTER TABLE events ADD NOT EXISTS longitude DECIMAL(10,7);
   ALTER TABLE events ADD COLUMN IF NOT EXISTS meeting_point TEXT;
   ALTER TABLE events ADD COLUMN IF NOT EXISTS include_location_in_email BOOLEAN DEFAULT true;
   ```
2. Geocoding al crear/editar evento con Nominatim (patrón ya existente).
3. `services/email.ts` → bloque "Punto de encuentro" en `sendReservationEmail`:
   - si `includeLocationInEmail` es false → no se muestra nada
   - dirección en texto + imagen `https://maps.googleapis.com/maps/api/staticmap?center=…`
     (con `GOOGLE_MAPS_API_KEY` en Render) + link `https://www.google.com/maps/search/?api=1&query=…`
   - si no hay coords → link `https://maps.google.com/?q=<dirección>` (sin key)
4. `routes/reservations.ts` pasa `meetingPoint`, `mapUrl`, `includeLocationInEmail`.

### Cambios app y web

5. `add-event.tsx` — sección "Punto de encuentro" con toggle + campo de dirección
   y preview (`react-native-maps`).
6. Web `events/[id]` — fila "Punto de encuentro" + link a Google Maps.
7. Web `EventCard` — sin cambios (ya muestra `location`).

### Pendiente de Mati

- **API key de Google Maps** → cargarla en Render como `GOOGLE_MAPS_API_KEY`
  (nunca commitear).

---

## Fase C — Quitar mocks (conectar lo que existe, ocultar lo demás)

| Pantalla | Acción |
|---|---|
| `discover.tsx` | Conectar `useServices()` y `useLodging()` (ya traen datos). **Ocultar** la sección Comida (no hay endpoint de restaurantes/menú) |
| `messages.tsx` | Conectar `GET /api/conversations/user/:id`; quitar los 3 mensajes hardcodeados; hacer funcionar el botón enviar |
| `profile.tsx` | Foto de perfil → persistente (Fase A). Ocultar pestañas logrados/actividades (siempre `[]`) |
| `services.tsx` | Quitar carrito/notificaciones/follow-ups hardcodeados |
| `restaurant/`, `menu-item/` | **Ocultar** sus accesos (no hay backend de comida) |
| `payment.tsx` | Revisar: el flujo real de pago de reservas ya va por `calendar-store.checkoutReservation` → MercadoPago |
| `help.tsx`, `privacy.tsx`, `settings.tsx` | Quitar los `Alert('próximamente')` que prometen algo inexistente |

**No tocar**: `socket.test.ts` (rojo preexistente), tests de reservas/overlap
(guard de double-booking), ni el flujo `pending → approved → confirmed`.

---

## Criterios de aceptación

- [ ] Crear evento con foto → la foto aparece en la **app** (detalle) y en **Netlify**.
- [ ] La foto sobrevive un redeploy de Render (está en Postgres).
- [ ] `GET /api/events` no crece en tamaño aunque todos los eventos tengan foto.
- [ ] Email de confirmación con mapa + dirección, y sin ellos si el toggle está apagado.
- [ ] Discover y Messages muestran datos reales (no vacío).
- [ ] No queda ningún import de `@/mocks/data` en pantallas activas.
- [ ] Tests backend en verde (excepto `socket.test.ts`, preexistente).

## Commits / fases

1. Fase A backend (limit + endpoint de imagen + serialización) + tests
2. Fase A app (picker + fix `event-detail`)
3. Fase B backend (migración + geocoding + email con mapa) + tests
4. Fase B app/web
5. Fase C mocks
