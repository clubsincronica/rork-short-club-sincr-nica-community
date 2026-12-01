# Superficies night sky — fin de las cards blancas con texto claro

**Fecha:** 2026-12-01
**Estado:** implementado
**Alcance:** front (`add/react-18`)

---

## 1. Problema

La paleta migró a tema oscuro ("microCósmos · Verano 26/27", fondo
`#0f1a24` + gradiente *night sky*), pero **muchas superficies quedaron
blancas** de la era scaffold. El texto, en cambio, sí se migró:

```ts
text: '#eef2f7',        // Texto principal  → CLARO
textLight: '#c9ced8',   // Texto secundario → CLARO
```

Resultado: card blanca + texto casi blanco = **ilegible**. No es un
detalle cosmético: es contenido que la persona no puede leer.

### 1.1 Casos reportados por Mati (verificados en el código)

| Dónde | Qué pasa | Archivo |
|---|---|---|
| "Mi Tablero" | `headerCard` con `rgba(255,255,255,0.85)` + `headerTitle` en `Colors.text` | `app/mi-tablero.tsx` |
| "Mi Tablero" | botón **"Crear Servicio o Evento"** con `backgroundColor: Colors.white` | `app/mi-tablero.tsx` |
| "Mi Tablero" | `statCard` (`Colors.white + '60'`), `quickActionCard` (`Colors.white + '80'`) | `app/mi-tablero.tsx` |
| "Mi Tablero" | floating cards del tablero: `item` con `backgroundColor: '#ffffff'` | `components/ProfilePriorityBoard.tsx` |
| "Crear acción" | `typeCard`, `categoryChip`, `navButton`, `reviewCard`, `scheduleSection` en `Colors.white` + texto claro | `app/create-action.tsx` |
| "Crear acción" | **inputs** con `backgroundColor: Colors.white` y `color: Colors.text` → no se ve lo que escribís | `app/create-action.tsx` |
| Modal del calendario | `backgroundColor: Colors.white` + textos `Colors.text`/`textLight` | `components/DatePickerModal.tsx` |

### 1.2 Alcance real

83 usos de `backgroundColor: Colors.white` en `app/` + 41 en
`components/`. No todos son bugs: `Colors.white` como **color de texto o
ícono** sobre fondo oscuro es correcto y no se toca.

## 2. Decisión

**Regla de superficie.** Cada superficie declara para qué está hecha:

| Tipo de superficie | Token | Uso |
|---|---|---|
| Card / chip / botón no seleccionado sobre el gradiente | `Colors.surface` (`rgba(255,255,255,0.08)`) | se transparenta al *night sky* |
| Card con más peso (highlight, hover, estado activo suave) | `Colors.surfaceStrong` (`rgba(255,255,255,0.13)`) | |
| Input / hoja modal / panel opaco | `Colors.panel` (`#16293a`) o `Colors.panelElevated` (`#1d3e4b`) | necesita opacidad para que el texto se lea |
| Borde de superficie | `Colors.surfaceBorder` (`rgba(255,255,255,0.18)`) | |
| Texto | `Colors.text` / `Colors.textLight` / `Colors.textMuted` | ya son claros: **no se tocan** |

### 2.1 El punto que hay que respetar

Al pasar una card de blanca a oscura, el texto que estaba **oscuro
encima** (`Colors.primary`, `Colors.ink`) pasa a ser invisible. Por eso
la migración no es un find&replace ciego:

- texto **claro** (`text`, `textLight`, `textSecondary`, `textMuted`) →
  se queda igual (empieza a leerse).
- texto **oscuro** (`primary`, `ink`, `textOnGold`) → pasa a un acento
  claro de la paleta: `Colors.clay` (`#99eef5`), `Colors.gold`
  (`#f4c542`) o `Colors.clayPastel` (`#afc6fe`), según el rol.

### 2.2 `Colors.white` como texto/icono no se toca

`color: Colors.white` sobre `backgroundColor: Colors.primary` es
correcto. Sólo se migran los **`backgroundColor`**.

## 3. Herramienta

`scripts/audit-light-surfaces.ts`:

1. Parsea los `StyleSheet.create({...})` de cada `.tsx` de `app/` y
   `components/` (sin dependencias: parser de llaves, no un AST completo).
2. Marca como **superficie clara** todo estilo cuyo `backgroundColor`
   sea `Colors.white`, `Colors.white + 'XX'`, `'#fff'`, `'#ffffff'`,
   `'#FFF'`, `'rgba(255,255,255,X)'`.
3. Empareja cada superficie con sus estilos de texto asociados por
   convención de nombre (`foo` → `fooText`, `fooTitle`, `fooLabel`,
   `fooSubtext`, `fooDescription`, `fooCaption`, `fooPlaceholder`).
4. Clasifica: **ILEGIBLE** (texto claro sobre fondo claro),
   **OK** (texto oscuro o sin texto), **REVISAR** (hay texto pero el
   emparejado fue ambiguo).
5. Con `--fix` aplica la migración de los `backgroundColor` claros a
   tokens night sky y reescribe los textos oscuros afectados.

Salida: exit code 1 si queda algún caso ILEGIBLE (queda como red de
seguridad en CI local).

## 4. Verificación

- `npx tsc --noEmit`: 186 errores = baseline exacto (0 nuevos).
- `npx tsx scripts/audit-light-surfaces.ts`: 0 ILEGIBLE.
- Smoke test con Playwright sobre la app web en producción, con sesión
  real, sobre las pantallas afectadas: `mi-tablero`, `create-action`,
  `profile`, modal del calendario.
- Contraste verificado con el cálculo WCAG (ratio ≥ 4.5:1 para texto
  normal) en cada par superficie/texto migrado.
