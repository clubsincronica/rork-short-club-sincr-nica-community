/**
 * Expansión de recurrencias de eventos.
 *
 * Un evento recurrente se guarda MATERIALIZADO: una fila por fecha (la
 * primera es la raíz de la serie y las demás apuntan a ella con
 * `parent_event_id`). Así la agenda, las reservas, el checkout y el tablero
 * siguen funcionando sin cambios: cada ocurrencia es un evento normal con su
 * propia `date`.
 *
 * Convención de días: **0 = domingo ... 6 = sábado** (igual que
 * `services.schedule.dayOfWeek`, que usa `Date.getDay()`).
 */

export const RECURRING_DAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

/** Tope de ocurrencias por serie (protege de rangos gigantic). */
export const MAX_RECURRING_OCCURRENCES = 200;

/**
 * Acepta los días en cualquiera de los dos formatos que usa la app:
 * - números 0-6 (0 = domingo), como `services.schedule.dayOfWeek`
 * - nombres en inglés ('monday', 'tuesday'...), como el selector de
 *   `create-action`
 * y devuelve siempre números 0-6, sin duplicados y ordenados.
 */
export function normalizeDaysOfWeek(input: unknown): number[] {
  const raw: any[] = Array.isArray(input) ? input : [];
  const out = new Set<number>();

  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 6) {
      out.add(item);
      continue;
    }
    if (typeof item === 'string') {
      const name = item.trim().toLowerCase();
      const asNumber = Number(name);
      if (Number.isInteger(asNumber) && asNumber >= 0 && asNumber <= 6) {
        out.add(asNumber);
        continue;
      }
      const index = RECURRING_DAY_NAMES.indexOf(name as any);
      if (index >= 0) out.add(index);
    }
  }

  return Array.from(out).sort((a, b) => a - b);
}

/** `'2026-03-18'` -> Date en UTC (evita el corrimiento por zona horaria). */
export function isoDateToUtc(value: string): Date | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function utcToIsoDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Devuelve las fechas (YYYY-MM-DD) de las ocurrencias de una serie.
 *
 * - Si `daysOfWeek` viene vacío => una sola ocurrencia (la fecha de inicio).
 * - Si la fecha de fin es anterior a la de inicio => una sola ocurrencia.
 * - Nunca devuelve más de `maxOccurrences` fechas.
 */
export function expandRecurrenceDates(options: {
  startDate: string;
  endDate?: string | null;
  daysOfWeek?: unknown;
  maxOccurrences?: number;
}): string[] {
  const start = isoDateToUtc(options.startDate || '');
  if (!start) return [];

  const days = normalizeDaysOfWeek(options.daysOfWeek);
  const max = Math.max(1, options.maxOccurrences ?? MAX_RECURRING_OCCURRENCES);
  const end = isoDateToUtc(options.endDate || '') ?? start;

  // Rango inválido o días sin elegir: una sola ocurrencia.
  if (end.getTime() < start.getTime() || days.length === 0) {
    return [utcToIsoDate(start)];
  }

  const dates: string[] = [];
  const cursor = new Date(start.getTime());

  while (cursor.getTime() <= end.getTime() && dates.length < max) {
    if (days.includes(cursor.getUTCDay())) {
      dates.push(utcToIsoDate(cursor));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates.length > 0 ? dates : [utcToIsoDate(start)];
}
