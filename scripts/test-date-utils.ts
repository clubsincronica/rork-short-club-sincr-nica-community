/**
 * Verificación de los helpers de fecha (`utils/date.ts`).
 *
 * El front no tiene runner de tests (sólo el backend usa Jest), así que esto
 * es un script de verificación que se corre a mano:
 *
 *   npx tsx scripts/test-date-utils.ts
 *
 * Salida: 0 si todo pasa, 1 si hay algún fallo.
 *
 * Por qué importa: el error clásico de estas fechas es parsear `YYYY-MM-DD`
 * con `new Date(...)`, que lo interpreta como UTC midnight. En Argentina
 * (UTC-3) el día "corre" para el anterior: un evento del 01/01 se muestra
 * el 31/12. Estos casos blindan ese comportamiento.
 */

import {
  arToIso,
  dateFromIso,
  formatDateAR,
  formatDateFullAR,
  formatDateLongAR,
  formatDateWeekdayAR,
  isValidDate,
  nightsBetween,
  toIsoDate,
} from '../utils/date';

type Case = [string, unknown, unknown];

const cases: Case[] = [
  // ── Formato en pantalla (argentino) ───────────────────────────────────────
  ['formatDateAR desde ISO', formatDateAR('2026-02-22'), '22/02/2026'],
  ['formatDateAR desde AR', formatDateAR('22/02/2026'), '22/02/2026'],
  ['formatDateAR desde Date', formatDateAR(new Date(2026, 1, 22)), '22/02/2026'],
  ['formatDateAR vacío', formatDateAR(''), ''],
  ['formatDateAR null', formatDateAR(null), ''],
  ['formatDateAR no corre de día', formatDateAR('2026-01-01'), '01/01/2026'],
  [
    'formatDateLongAR',
    formatDateLongAR('2026-01-15'),
    '15 de enero de 2026',
  ],
  [
    'formatDateFullAR',
    formatDateFullAR('2026-01-15'),
    'jueves, 15 de enero de 2026',
  ],
  ['formatDateWeekdayAR', formatDateWeekdayAR('2026-01-15'), 'jue 15/01/2026'],
  [
    'formatDateWeekdayAR (lunes)',
    formatDateWeekdayAR('2026-01-19'),
    'lun 19/01/2026',
  ],
  [
    'formatDateWeekdayAR (domingo)',
    formatDateWeekdayAR('2026-01-18'),
    'dom 18/01/2026',
  ],

  // ── Conversión ────────────────────────────────────────────────────────────
  ['arToIso', arToIso('22/02/2026'), '2026-02-22'],
  ['arToIso ida y vuelta', arToIso('2026-02-22'), '2026-02-22'],
  ['arToIso rechaza 31/02', arToIso('31/02/2026'), null],
  ['arToIso acepta 29/02/2024', arToIso('29/02/2024'), '2024-02-29'],
  ['arToIso rechaza 29/02/2025', arToIso('29/02/2025'), null],
  ['arToIso vacío', arToIso(''), null],

  // ── Parseo local ──────────────────────────────────────────────────────────
  ['dateFromIso', dateFromIso('2026-02-22')?.getDate(), 22],
  ['dateFromIso rechaza AR', dateFromIso('22/02/2026'), null],
  ['toIsoDate', toIsoDate(new Date(2026, 1, 22)), '2026-02-22'],

  // ── Cálculos ──────────────────────────────────────────────────────────────
  ['nightsBetween', nightsBetween('2026-02-22', '2026-02-25'), 3],
  ['nightsBetween invertido', nightsBetween('2026-02-25', '2026-02-22'), 0],
  ['isValidDate ok', isValidDate('22/02/2026'), true],
  ['isValidDate mal', isValidDate('31/02/2026'), false],
];

let failed = 0;

for (const [name, got, expected] of cases) {
  const ok = got === expected;
  if (!ok) failed++;
  console.log(
    `${ok ? 'OK  ' : 'FAIL'} ${name} -> ${JSON.stringify(got)}${
      ok ? '' : ` (esperado ${JSON.stringify(expected)})`
    }`
  );
}

console.log(failed === 0 ? '\nTODO OK' : `\n${failed} FALLOS`);
process.exit(failed === 0 ? 0 : 1);
