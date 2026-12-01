/**
 * Fechas de la app: la base guarda ISO (`YYYY-MM-DD`), las personas ven el
 * formato argentino (`DD/MM/AAAA`).
 *
 * Regla de oro: **nada de `new Date('YYYY-MM-DD')` para formatear**. Ese
 * string se parsea como UTC midnight, así que en Argentina (UTC-3) el día
 * "se corre" para el día anterior. Por eso el ISO se parte con `split('-')`
 * y los `Date` se construyen con la hora local.
 */

export const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

/** Encabezados de la grilla: la semana argentina arranca el lunes. */
export const WEEKDAYS_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const AR_DATE_REGEX = /^\d{2}\/\d{2}\/\d{4}$/;

/** `Date` → `YYYY-MM-DD` usando la fecha local (no UTC). */
export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Hoy en ISO (`YYYY-MM-DD`). */
export function todayIsoDate(): string {
  return toIsoDate(new Date());
}

/**
 * `YYYY-MM-DD` → `Date` local (medianoche local).
 *
 * Es el camino seguro para pasar de una fecha guardada a un objeto `Date`
 * manipulable (comparaciones, grilla del calendario).
 */
export function dateFromIso(value?: string | null): Date | null {
  if (!value || !ISO_DATE_REGEX.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `DD/MM/AAAA` → `YYYY-MM-DD`. Devuelve `null` si no es una fecha válida. */
export function arToIso(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();

  // Ya viene ISO: se normaliza igual (por si viene con formato raro).
  if (ISO_DATE_REGEX.test(trimmed)) {
    const [year, month, day] = trimmed.split('-').map(Number);
    return isRealDate(year, month, day) ? trimmed : null;
  }

  if (!AR_DATE_REGEX.test(trimmed)) return null;

  const [day, month, year] = trimmed.split('/').map(Number);
  if (!isRealDate(year, month, day)) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** ¿Es una fecha que existe en el calendario? (rechaza 31/02/2026). */
function isRealDate(year: number, month: number, day: number): boolean {
  if (!year || !month || !day) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/**
 * Formatea una fecha para que la persona la lea en formato argentino.
 *
 * Acepta ISO (`YYYY-MM-DD`), `DD/MM/AAAA` o un `Date`.
 */
export function formatDateAR(value?: string | Date | null): string {
  if (!value) return '';

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const day = String(value.getDate()).padStart(2, '0');
    const month = String(value.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${value.getFullYear()}`;
  }

  const trimmed = value.trim();
  if (ISO_DATE_REGEX.test(trimmed)) {
    const [year, month, day] = trimmed.split('-');
    return `${day}/${month}/${year}`;
  }
  if (AR_DATE_REGEX.test(trimmed)) return trimmed;

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${parsed.getFullYear()}`;
  }

  return trimmed;
}

/**
 * Formato largo en castiliano: "15 de enero de 2026".
 * Para los títulos y resúmenes donde entra mejor la fecha escrita.
 */
export function formatDateLongAR(value?: string | Date | null): string {
  if (!value) return '';

  let day: number;
  let month: number;
  let year: number;

  if (value instanceof Date) {
    day = value.getDate();
    month = value.getMonth() + 1;
    year = value.getFullYear();
  } else {
    const trimmed = value.trim();
    if (ISO_DATE_REGEX.test(trimmed)) {
      [year, month, day] = trimmed.split('-').map(Number);
    } else if (AR_DATE_REGEX.test(trimmed)) {
      [day, month, year] = trimmed.split('/').map(Number);
    } else {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return trimmed;
      day = parsed.getDate();
      month = parsed.getMonth() + 1;
      year = parsed.getFullYear();
    }
  }

  if (!day || !month || !year) return '';
  return `${day} de ${MONTHS_ES[month - 1].toLowerCase()} de ${year}`;
}

const WEEKDAYS_FULL_ES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

/** Igual que `WEEKDAYS_FULL_ES` pero abreviado, indexado como `getDay()`. */
const WEEKDAYS_FROM_SUNDAY_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/** Descompone un valor de fecha en día / mes / año, sin parsear con UTC. */
function partsOf(value?: string | Date | null): { day: number; month: number; year: number } | null {
  if (!value) return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return { day: value.getDate(), month: value.getMonth() + 1, year: value.getFullYear() };
  }

  const trimmed = value.trim();
  let day: number;
  let month: number;
  let year: number;

  if (ISO_DATE_REGEX.test(trimmed)) {
    [year, month, day] = trimmed.split('-').map(Number);
  } else if (AR_DATE_REGEX.test(trimmed)) {
    [day, month, year] = trimmed.split('/').map(Number);
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    day = parsed.getDate();
    month = parsed.getMonth() + 1;
    year = parsed.getFullYear();
  }

  if (!day || !month || !year) return null;
  return { day, month, year };
}

/** "lunes, 15 de enero de 2026". */
export function formatDateFullAR(value?: string | Date | null): string {
  const parts = partsOf(value);
  if (!parts) return value ? String(value) : '';
  const date = new Date(parts.year, parts.month - 1, parts.day);
  const weekday = WEEKDAYS_FULL_ES[date.getDay()];
  return `${weekday}, ${parts.day} de ${MONTHS_ES[parts.month - 1].toLowerCase()} de ${parts.year}`;
}

/** "lun 15/01/2026" — día de semana corto + fecha argentina. */
export function formatDateWeekdayAR(value?: string | Date | null): string {
  const parts = partsOf(value);
  if (!parts) return value ? String(value) : '';
  const date = new Date(parts.year, parts.month - 1, parts.day);
  // `getDay()` indexa desde el domingo (0), a diferencia de `WEEKDAYS_ES`.
  const weekday = WEEKDAYS_FROM_SUNDAY_ES[date.getDay()].toLowerCase();
  return `${weekday} ${formatDateAR(value)}`;
}

/** Noches entre dos fechas ISO (`check-out` - `check-in`). */
export function nightsBetween(checkIn?: string | null, checkOut?: string | null): number {
  const start = dateFromIso(checkIn);
  const end = dateFromIso(checkOut);
  if (!start || !end) return 0;
  const diff = end.getTime() - start.getTime();
  return Math.max(0, Math.round(diff / (1000 * 60 * 60 * 24)));
}

/**
 * Valida que un string sea una fecha utilizable.
 * Acepta ISO y `DD/MM/AAAA`.
 */
export function isValidDate(value?: string | null): boolean {
  if (!value) return false;
  return arToIso(value) !== null;
}
