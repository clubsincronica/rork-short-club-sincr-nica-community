/**
 * El SELECT de reservas del checkout unificado.
 *
 * Regresión: `reservations.item_date` es DATE y `events.date` es TEXT. Con
 * `COALESCE(r.item_date, e.date)` Postgres tiraba
 * "COALESCE types date and text cannot be matched" y el listado de reservas
 * del usuario devolvía 500. El cast a texto deja el COALESCE coherente y
 * además devuelve la fecha como string 'YYYY-MM-DD', que es lo que espera
 * la app.
 *
 * Estos tests no tocan la base: verifican el SQL que se arma.
 */

const mockQuery = jest.fn();

jest.mock('../db/postgres-client', () => ({
  query: (...args: any[]) => mockQuery(...args),
}));

import {
  getReservationsByUserId,
  getReservationsByProviderId,
} from '../models/reservation';

/** SQL de la última consulta ejecutada. */
function lastSql(): string {
  return String(mockQuery.mock.calls[mockQuery.mock.calls.length - 1][0]);
}

describe('SELECT de reservas (checkout unificado)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockResolvedValue([]);
  });

  it(' castea item_date a texto antes del COALESCE con events.date', async () => {
    await getReservationsByUserId(7);
    const sql = lastSql();

    // `events.date` es TEXT y `reservations.item_date` es DATE: sin el cast,
    // el COALESCE mezcla DATE con TEXT y Postgres rechaza la consulta.
    expect(sql).toContain('COALESCE(r.item_date::text, e.date)');
    expect(sql).not.toMatch(/COALESCE\(r\.item_date,\s*e\.date\)/);
  });

  it('devuelve item_date e item_end_date como texto (formato YYYY-MM-DD)', async () => {
    await getReservationsByUserId(7);
    const sql = lastSql();

    expect(sql).toContain('r.item_end_date::text AS item_end_date');
  });

  it('arma el mismo SELECT para el listado del proveedor', async () => {
    await getReservationsByProviderId(3);
    const sql = lastSql();

    expect(sql).toContain('COALESCE(r.item_date::text, e.date)');
  });

  it('no rompe el COALESCE del resto de los campos genéricos', async () => {
    await getReservationsByUserId(7);
    const sql = lastSql();

    expect(sql).toContain('COALESCE(r.item_type, CASE');
    expect(sql).toContain('COALESCE(r.item_title, e.title, sv.title, pr.title, lg.title)');
    expect(sql).toContain('COALESCE(r.item_time, e.start_time)');
    expect(sql).toContain('COALESCE(r.item_location, e.location, lg.location)');
  });
});
