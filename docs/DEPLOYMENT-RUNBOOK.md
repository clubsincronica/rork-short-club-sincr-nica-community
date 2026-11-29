# Runbook de deploy y desarrollo — Club Sincrónica (web)

> Actualizado 2026-11-29 (diagnóstico + fixes aplicados por Ozzy).

## TL;DR — qué estaba roto

1. **CORS en Render** (`backend/src/server.ts` + `backend/src/config/cors.ts`):
   la allowlist se armaba con `PRODUCTION_DEFAULTS` + `CORS_ORIGINS`, y **Render
   no tenía `CORS_ORIGINS` configurado**. Todo origin fuera de la lista recibía
   **HTTP 500 `Not allowed by CORS`** → sin eventos, sin login, sin reservas, sin
   crear eventos. Cada deploy nuevo de EAS genera un subdominio distinto
   (`...--<id>.expo.app`) → quedaba bloqueado al instante.
2. **El bundle web publicado era viejo**: la URL que se usaba
   (`...--fx2a3l1d06.expo.app`) servía el build anterior al "wiring real del
   backend" → los eventos del `OnTodayBoard` seguían siendo mocks.
3. **Permiso de creación de eventos**: el front exigía `user.isServiceProvider`,
   pero **ninguna cuenta de la base tiene `is_host = 1`** y el backend no exige
   ese flag para `POST /api/events` → nadie podía crear eventos.
4. **`Alert.alert` es no-op en react-native-web** → los diálogos de error/éxito
   no se veían y el `router.back()` del callback nunca corría (se ve como
   "no pasa nada"). Fix: `utils/alert-web.ts` (`installWebAlert`) invocado en
   `app/_layout.tsx`.
5. **`eas update create` no existe**: el comando correcto es `eas update` (OTA
   nativo) o `eas deploy` (web). Y se estaba ejecutando en el repo equivocado.

## Repos: cuál es el activo

| Ruta | Rama | Estado |
|---|---|---|
| `rork-short-club-sincr-nica-community` | `add/react-18` | ✅ **ÚNICO working copy** (Expo 53 / RN 0.79) |
| `rork-short-club-sincr-nica-community-main` | `master` | ❌ scaffold congelado — NO trabajar ahí |
| `rork-backend-cors` | `fix/backend-cors-env` | worktree auxiliar del backend |

El `-main` tiene el índice de git destruido (390 archivos staged como borrados
pero presentes en disco). No afecta al build, pero ensucia los diffs.

## Deploy de la web (EAS Hosting)

```bash
cd C:/Users/tom_w/my-app/rork-short-club-sincr-nica-community
npm run export:prod          # = node scripts/export-web.mjs prod  (API ABSOLUTA)
npx eas deploy --prod --alias beta --non-interactive
```

> ⚠️ **No usar `npx expo export --platform web` a secas.**
> `EXPO_PUBLIC_API_BASE_URL` se *inlinea* en el bundle. Si un export queda con
> `relative` y ese bundle se publica, el host estático de Expo devuelve el
> **HTML del SPA** en vez de la API: la app "carga bien" pero sin datos, sin
> sesión y con la pantalla de onboarding. Es un fallo silencioso.
> `scripts/export-web.mjs` pone la variable explícita y limpia la caché de
> Metro (`--clear`). Además `utils/api-config.ts` tiene una red de seguridad:
> si detecta `relative` en un host que no es local, cae a la URL absoluta del
> backend y lo avisa por consola.

URLs resultantes (usar siempre las **estables**):

- **Producción:** `https://clubsincronica-beta-testing.expo.app`
- **Alias:** `https://clubsincronica-beta-testing--beta.expo.app`
- Cada deploy además genera `...--<id>.expo.app` (no usar: cambia y hay que
  agregarlo a la allowlist de CORS).

> Las dos URLs de arriba ya están en la allowlist de CORS de Render.

### Verificar el bundle antes de publicar

```bash
# tiene que dar > 0 y el guard presente
Select-String -Path dist\_expo\static\js\web\*.js -Pattern "clubsincronica-backend\.onrender\.com"
```

## CORS en Render (lo que hay que setear)

Render → `clubsincronica-backend` → **Environment** → `CORS_ORIGINS`:

```
localhost,127.0.0.1,https://clubsincronica-beta-testing.expo.app,https://clubsincronica-beta-testing--beta.expo.app
```

- `localhost` / `127.0.0.1` como *hostname pelado* habilitan cualquier esquema
  y puerto (el dev server de Expo usa 8081, EAS usa 19006, etc.).
- Guardar la variable **reinicia el servicio** (`getAllowedOrigins()` se lee
  una vez al arrancar el server).
- Ojo: `PRODUCTION_DEFAULTS` ya trae `clubsincronica.app`, `rork.com` y
  `...--fx2a3l1d06.expo.app`.

## Desarrollo local en el browser

### Opción A (recomendada) — dev server con hot reload
```bash
cd C:/Users/tom_w/my-app/rork-short-club-sincr-nica-community
npx expo start --web      # abre en http://localhost:8081
```
Funciona **siempre que `localhost` esté en `CORS_ORIGINS` de Render**.

### Opción B — build estático + proxy propio (no depende de Render)
```bash
cd C:/Users/tom_w/my-app/rork-short-club-sincr-nica-community
npm run export:local        # = node scripts/export-web.mjs local  (API relativa)
node scripts/dev-web.mjs    # o: npm run dev:web
# abrir http://localhost:8788
```
El proxy sirve la app y reenvía `/api`, `/health`, `/socket.io` a Render
**borrando el header `Origin`** → el backend no aplica CORS y responde 200.

> `npm run export:local` es equivalente al bloque con `$env:` que se usaba
> antes, pero sin dejar la variable suelta en la sesión de PowerShell (que
> terminaba contaminando el export de producción).

## Comandos útiles

```bash
npx tsc --noEmit                          # typecheck (quedan ~200 errores preexistentes)
node scripts/dev-web.mjs --port=8788      # proxy + static
npx eas deploy --prod --alias beta        # deploy web
npx eas whoami                            # club_sincronica
```

## MercadoPago + comisión de plataforma

### Estado verificado en prod (2026-11-29)
- `/api/oauth/mp/status` → `connected: true` para `matias.cazeaux@gmail.com`
  (ya tiene `mp_access_token` en `users`).
- `MERCADOPAGO_APP_ID` y `MERCADOPAGO_CLIENT_SECRET` están seteados (el endpoint
  `/api/oauth/mp/connect` devuelve la URL de autorización).
- **La comisión vive en `platform_settings.commission_rate`** (0–1). El backend la
  lee en `getCommissionRate()` y la aplica en `payments.ts` y `spaces.ts`
  (`marketplace_fee` / `appFeeAmount`).
- Las cuentas del club se elevan a `superuser` en cada boot del backend
  (`backend/src/config/club-admin.ts`) → la tab Admin puede configurar la comisión.
- El rol se resuelve **desde la DB** en las rutas protegidas
  (`backend/src/middleware/roles.ts`): la promoción aplica al instante, sin
  necesidad de volver a iniciar sesión.
- **Comisión configurada en 3%** (`commission_rate = 0.03`) vía
  `PUT /api/admin/settings`. Se cambia desde la tab **Admin → Configuración de
  Plataforma** o por API:
  ```bash
  curl -X PUT https://clubsincronica-backend.onrender.com/api/admin/settings \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    -d '{"commission_rate":0.03}'
  ```

### Variables que hay que corregir en Render (¡importante!)
| Variable | Valor actual (mal) | Valor correcto |
|---|---|---|
| `MERCADOPAGO_REDIRECT_URI` | `https://rork-short-club-sincr-nica-community-production.up.railway.app/api/oauth/mp/callback` (Railway **no existe más**: "Application not found") | `https://clubsincronica-backend.onrender.com/api/oauth/mp/callback` |
| `MERCADOPAGO_SUCCESS_REDIRECT` | `https://clubsincronica.app/mp-connected` (ese dominio no resuelve en DNS) | `https://clubsincronica-beta-testing.expo.app/mp-connected` |

> `clubsincronica.app` **no existe en DNS** → nunca lo uses como redirect.
>
> El `redirect_uri` **tiene que coincidir EXACTAMENTE** con el callback
> registrado en el panel de MercadoPago (App ID `6012549352137566`). Hay que
> actualizarlo también del lado de MercadoPago, no solo en Render.
>
> Comosafety net, el backend ahora deriva el `redirect_uri` del propio host
> cuando la env var falta, y devuelve al origin de la app (vía `state`) en vez
> de a un dominio muerto.

### MercadoPago en la app
- La pantalla **Métodos de Pago** (`/payment-methods`) tiene la sección
  **"Cobrar con MercadoPago"**: muestra el estado de la vinculación y abre el
  OAuth de MercadoPago (la app marketplace) para recibir pagos.
- El backend expone: `GET /api/oauth/mp/status`, `GET /api/oauth/mp/connect`,
  `DELETE /api/oauth/mp/disconnect`, `GET /api/oauth/mp/callback`.

### OJO: el checkout de *eventos* no cobra
`createReservation(eventId, spots, 'free' | 'pending')` → la reserva queda con
`payment_status: pending` y **sin MercadoPago**. MP está cableado para
**reservas de espacios/cowork** (`/api/spaces/pay/mercadopago/:bookingId`) y
para el checkout de productos/carrito. Si querés cobrar la reserva de eventos
con MP, hay que developedarlo (usar `/api/payments/mercadopago/create-preference`
con el `bookingId` de la reserva).

## Método de Cobro (cuentas bancarias)
- Pantalla: `/bank-accounts`, accesible desde **Perfil → Método de Cobro**.
- Guarda contra `/api/users/me/bank-accounts` (Postgres, tabla `bank_accounts`).
- Permite varias cuentas con % de reparto (total ≤ 100 %). Primera cuenta = primaria.
- `country_code` = `AR`; los campos son CBU/alias (21-22 dígitos), no IBAN.

## Backlog técnico (no bloquea la web)

- ~209 errores de TypeScript preexistentes: faltan tipos de la rama cowork en
  `types/user.ts` (ya se recuperaron los principales: `SubSpace`, `CoWorkSpace`,
  `BankAccount`, `SpaceBooking`, `ProfilePriorityItem`, etc.) y las pantallas
  `bank-accounts`, `mi-tablero`, `user-profile` usan APIs que ya no existen en
  los stores.
- `backend/src/routes/users.ts` (`POST /api/auth`): crea usuarios nuevos si el
  email no existe y acepta `isHost` en el body → cualquiera puede auto-crearse
  una cuenta "provider". La validación de password (8-128) ya impide el login
  con password vacío, pero la creación sin password sigue abierta.
- El backend sigue exponiendo `role`/`is_host` sin normalizar en el front para
  cuentas de club: hoy se resuelve en `constants/club.ts` (`canManageEvents`).
  Lo correcto es setear `is_host = 1` en la base para las cuentas del club.
