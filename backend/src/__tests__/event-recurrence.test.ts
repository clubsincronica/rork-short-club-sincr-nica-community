/**
 * Recurrencia de eventos (2026-12-04).
 *
 * Antes, `create-action` ofrecía "evento recurrente" (fechas + días) y el
 * front mandaba esos campos, pero la tabla `events` no los tenía ⇒ se perdían
 * en silencio y los recurrentes NO funcionaban.
 *
 * Acá se cubre:
 *  · la normalización de los días (0-6 / nombres en inglés),
 *  · la expansión de las fechas de la serie (materializada: 1 fila por fecha),
 *  · que las columnas de recurrencia estén declaradas como migración
 *    idempotente (`ADD COLUMN IF NOT EXISTS`), para que un deploy no rompa.
 */
import {
  expandRecurrenceDates,
  normalizeDaysOfWeek,
  MAX_RECURRING_OCCURRENCES,
} from '../utils/recurrence';
import { EVENTS_SCHEMA_COLUMNS } from '../db/schema-migrations';

describe('normalizeDaysOfWeek', () => {
  it('acepta los nombres en inglés que usa el selector de create-action', () => {
    expect(normalizeDaysOfWeek(['monday', 'wednesday', 'friday'])).toEqual([1, 3, 5]);
  });

  it('acepta números 0-6 (0 = domingo, como services.schedule.dayOfWeek)', () => {
    expect(normalizeDaysOfWeek([0, 2, 4])).toEqual([0, 2, 4]);
  });

  it('deduplica, ordena y descarta lo que no es un día válido', () => {
    expect(normalizeDaysOfWeek(['friday', 5, 'lunes', 9, -1, null])).toEqual([5]);
  });

  it('devuelve lista vacía si no hay días', () => {
    expect(normalizeDaysOfWeek(undefined)).toEqual([]);
    expect(normalizeDaysOfWeek([])).toEqual([]);
  });
});

describe('expandRecurrenceDates', () => {
  it('genera una ocurrencia por cada día seleccionado dentro del rango', () => {
    // 2026-03-16 es lunes. Lunes y miércoles entre 16/03 y 31/03.
    const dates = expandRecurrenceDates({
      startDate: '2026-03-16',
      endDate: '2026-03-31',
      daysOfWeek: ['monday', 'wednesday'],
    });
    expect(dates).toEqual([
      '2026-03-16', '2026-03-18', '2026-03-23', '2026-03-25',
      '2026-03-30',
    ]);
  });

  it('respeta el orden de los días (0 = domingo)', () => {
    const dates = expandRecurrenceDates({
      startDate: '2026-03-16',
      endDate: '2026-03-22',
      daysOfWeek: [0], // domingo
    });
    expect(dates).toEqual(['2026-03-22']);
  });

  it('sin días elegidos devuelve una sola ocurrencia (la de inicio)', () => {
    expect(
      expandRecurrenceDates({ startDate: '2026-03-16', endDate: '2026-04-16', daysOfWeek: [] })
    ).toEqual(['2026-03-16']);
  });

  it('con rango invertido devuelve una sola ocurrencia (no rompe)', () => {
    expect(
      expandRecurrenceDates({ startDate: '2026-04-16', endDate: '2026-03-16', daysOfWeek: [1] })
    ).toEqual(['2026-04-16']);
  });

  it('acota la cantidad de ocurrencias (protege de rangos gigantic)', () => {
    const dates = expandRecurrenceDates({
      startDate: '2020-01-01',
      endDate: '2030-01-01',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      maxOccurrences: 25,
    });
    expect(dates).toHaveLength(25);
  });

  it('el tope por defecto está acotado', () => {
    const dates = expandRecurrenceDates({
      startDate: '2020-01-01',
      endDate: '2035-01-01',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    });
    expect(dates.length).toBeLessThanOrEqual(MAX_RECURRING_OCCURRENCES);
  });

  it('con fecha de inicio inválida no genera ocurrencias', () => {
    expect(expandRecurrenceDates({ startDate: 'no-es-fecha', daysOfWeek: [1] })).toEqual([]);
  });
});

describe('migración de columnas de events', () => {
  const names = EVENTS_SCHEMA_COLUMNS.map((c) => c.name);

  it('declara las 5 columnas de recurrencia', () => {
    expect(names).toEqual(
      expect.arrayContaining([
        'is_recurring',
        'recurring_start_date',
        'recurring_end_date',
        'days_of_week',
        'parent_event_id',
      ])
    );
  });

  it('todas las sentencias son idempotentes (IF NOT EXISTS)', () => {
    for (const column of EVENTS_SCHEMA_COLUMNS) {
      expect(column.ddl).toMatch(/ADD COLUMN IF NOT EXISTS/i);
    }
  });
});
