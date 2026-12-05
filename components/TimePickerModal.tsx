import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Colors } from '@/constants/colors';

/**
 * Selectores táctiles de hora (modales custom, sin librería nativa).
 *
 * Misma philosophy que `DatePickerModal` (ver
 * `docs/superpowers/specs/2026-12-01-selector-fecha-tactil-design.md`):
 * **no se puede escribir una hora mal**. Dos columnas con scroll
 * (horas / minutos), snap a la posición, y confirmación explícita.
 *
 * - No requiere un módulo nativo nuevo => no obliga a rehacer el APK.
 * - Los minutos van en pasos de 5 (`step`), que alcanza para eventos y
 *   servicios del club y evita el "minuto 47" que nadie quiere.
 */

export type TimePickerModalProps = {
  visible: boolean;
  onClose: () => void;
  /** Valor actual en `HH:MM`. Si viene vacío, arranca en 10:00. */
  value?: string | null;
  /** Emite la hora elegida en `HH:MM` (24 h, con cero adelante). */
  onSelect: (time: string) => void;
  title?: string;
  /** Paso de los minutos (por defecto 5). */
  step?: number;
  /** Hora mínima seleccionable (`HH:MM`). */
  minTime?: string;
  /** Hora máxima seleccionable (`HH:MM`). */
  maxTime?: string;
};

export const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));

export function buildMinutes(step: number): string[] {
  const safeStep = step >= 1 && step <= 30 ? step : 5;
  const minutes: string[] = [];
  for (let m = 0; m < 60; m += safeStep) minutes.push(String(m).padStart(2, '0'));
  // Si el paso no divide 60, se agrega el último minuto para no perder 59.
  if (minutes[minutes.length - 1] !== '59') minutes.push('59');
  return minutes;
}

/** `'10:30'` -> `{ hour: '10', minute: '30' }` (si no parsea, 10:00). */
export function parseTime(value?: string | null): { hour: string; minute: string } {
  const match = String(value ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { hour: '10', minute: '00' };
  const hour = String(Math.min(23, Number(match[1]))).padStart(2, '0');
  const minute = String(Math.min(59, Number(match[2]))).padStart(2, '0');
  return { hour, minute };
}

/** `'10:30'` -> minutos desde medianoche (para comparar rangos). */
export function timeToMinutes(value?: string | null): number {
  const { hour, minute } = parseTime(value);
  return Number(hour) * 60 + Number(minute);
}

/** Minutos desde medianoche -> `'HH:MM'`. */
export function minutesToTime(total: number): string {
  const safe = Math.max(0, Math.min(24 * 60 - 1, Math.round(total)));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * ¿Se superponen dos rangos `HH:MM-HH:MM`?
 * Se usa para avisar, al agregar un horario de servicio, que el rango chosen
 * pisa otro ya configurado (antes sólo se detectaban duplicados exactos y
 * los solapamientos se descubrían al final, al reservar).
 */
export function rangesOverlap(a: string, b: string): boolean {
  const parseRange = (range: string): [number, number] | null => {
    const match = String(range ?? '').trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
    if (!match) return null;
    return [timeToMinutes(match[1]), timeToMinutes(match[2])];
  };
  const rangeA = parseRange(a);
  const rangeB = parseRange(b);
  if (!rangeA || !rangeB) return false;
  return rangeA[0] < rangeB[1] && rangeB[0] < rangeA[1];
}

const ITEM_HEIGHT = 44;

/**
 * Cuántas filas se ven a la vez en cada rueda.
 *
 * IMPORTANTE: el `ScrollView` de la rueda necesita un alto FIJO. Sin él, el
 * scroll grows hasta la altura de su contenido (24 horas × 44 px ≈ 1056 px) y
 * el modal queda más alto que la pantalla: como la hoja está pegada abajo
 * (`justifyContent: 'flex-end'`), la parte de ARRIBA (el título, el preview y
 * las primeras filas de cada rueda) queda FUERA de la vista y no se puede
 * alcanzar => los minutos "00".."20" quedaban inalcanzables.
 *
 * Con 5 filas (220 px) el modal entra en cualquier teléfono y la rueda hace
 * scroll interno con snap.
 */
const VISIBLE_ITEMS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;

type TimeWheelProps = {
  hour: string;
  minute: string;
  onChangeHour: (hour: string) => void;
  onChangeMinute: (minute: string) => void;
  minutes: string[];
  /** Hora mínima seleccionable (`HH:MM`). */
  minTime?: string;
  /** Hora máxima seleccionable (`HH:MM`). */
  maxTime?: string;
};

/**
 * Las dos ruedas (horas / minutos). Se usa dentro de los modales.
 *
 * Nota: el scroll es "táctil" y con snap; además cada fila es un botón
 * pulsable, así que alcanza con tocar la hora.
 */
export function TimeWheel({
  hour,
  minute,
  onChangeHour,
  onChangeMinute,
  minutes,
  minTime,
  maxTime,
}: TimeWheelProps) {
  const hourRef = useRef<ScrollView | null>(null);
  const minuteRef = useRef<ScrollView | null>(null);

  const isDisabled = (candidate: string): boolean => {
    const total = timeToMinutes(candidate);
    if (minTime && total < timeToMinutes(minTime)) return true;
    if (maxTime && total > timeToMinutes(maxTime)) return true;
    return false;
  };

  const renderColumn = (
    items: string[],
    selected: string,
    onChange: (value: string) => void,
    scrollRef: React.MutableRefObject<ScrollView | null>,
    label: string,
    isHourColumn: boolean
  ) => (
    <View style={styles.column}>
      <Text style={styles.columnLabel}>{label}</Text>
      <ScrollView
        ref={scrollRef}
        style={styles.wheel}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        contentContainerStyle={styles.columnContent}
        onMomentumScrollEnd={(e) => {
          const index = Math.round(e.nativeEvent.contentOffset.y / ITEM_HEIGHT);
          const clamped = Math.max(0, Math.min(items.length - 1, index));
          onChange(items[clamped]);
        }}
      >
        {items.map((item, index) => {
          const active = item === selected;
          // En la columna de horas se mira el rango completo; en la de
          // minutos el límite depende de la hora elegida.
          const disabled = isHourColumn
            ? isDisabled(`${item}:00`) || isDisabled(`${item}:59`)
            : false;
          return (
            <Pressable
              key={item}
              onPress={() => {
                onChange(item);
                scrollRef.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: true });
              }}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled }}
              accessibilityLabel={`${label} ${item}`}
              style={[styles.item, active ? styles.itemActive : null, disabled ? styles.itemDisabled : null]}
            >
              <Text style={[styles.itemText, active ? styles.itemTextActive : null]}>{item}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.columns}>
      {renderColumn(HOURS, hour, onChangeHour, hourRef, 'Hora', true)}
      {renderColumn(minutes, minute, onChangeMinute, minuteRef, 'Minuto', false)}
    </View>
  );
}

export function TimePickerModal({
  visible,
  onClose,
  value,
  onSelect,
  title = 'Elegir hora',
  step = 5,
  minTime,
  maxTime,
}: TimePickerModalProps) {
  const minutes = useMemo(() => buildMinutes(step), [step]);
  const initial = useMemo(() => parseTime(value), [value]);

  const [hour, setHour] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);

  // Al abrir, se resincroniza con el valor externo (puede haber cambiado
  // mientras el modal estaba cerrado).
  useEffect(() => {
    if (!visible) return;
    const next = parseTime(value);
    setHour(next.hour);
    setMinute(next.minute);
  }, [visible, value]);

  const handleSelect = () => {
    const candidate = `${hour}:${minute}`;
    if (minTime && timeToMinutes(candidate) < timeToMinutes(minTime)) return;
    if (maxTime && timeToMinutes(candidate) > timeToMinutes(maxTime)) return;
    onSelect(candidate);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.preview}>{`${hour}:${minute}`}</Text>

          <TimeWheel
            hour={hour}
            minute={minute}
            onChangeHour={setHour}
            onChangeMinute={setMinute}
            minutes={minutes}
            minTime={minTime}
            maxTime={maxTime}
          />

          <Text style={styles.helper}>Tocá o desplazá para elegir. Los minutos van de 5 en 5.</Text>

          <View style={styles.actions}>
            <Pressable style={[styles.button, styles.cancelButton]} onPress={onClose} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancelar</Text>
            </Pressable>
            <Pressable style={[styles.button, styles.confirmButton]} onPress={handleSelect} accessibilityRole="button">
              <Text style={styles.confirmText}>Confirmar</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Modal para elegir un RANGO (desde → hasta) en dos pasos.
 *
 * Se usa para los horarios de los servicios (`HH:MM-HH:MM`), que antes se
 * escribían a mano en un único campo: `10:00-2:00`, `25:00-26:00` o
 * `10.00-12.00` pasaban el regex y se descubrían recién al final.
 *
 * Paso 1: "¿Desde qué hora?" · Paso 2: "¿Hasta qué hora?" (con el mínimo
 * restringido a la hora de inicio ⇒ no se puede elegir un fin anterior).
 */
export type TimeRangePickerModalProps = {
  visible: boolean;
  onClose: () => void;
  /** Emite el rango en `HH:MM-HH:MM`. */
  onSelect: (range: string) => void;
  /** Rangos ya configurados, para detectar solapamientos. */
  existingRanges?: string[];
  title?: string;
  step?: number;
};

export function TimeRangePickerModal({
  visible,
  onClose,
  onSelect,
  existingRanges = [],
  title = 'Agregar horario',
  step = 5,
}: TimeRangePickerModalProps) {
  const minutes = useMemo(() => buildMinutes(step), [step]);
  const [phase, setPhase] = useState<'start' | 'end'>('start');
  const [startHour, setStartHour] = useState('10');
  const [startMinute, setStartMinute] = useState('00');
  const [endHour, setEndHour] = useState('12');
  const [endMinute, setEndMinute] = useState('00');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setPhase('start');
    setStartHour('10');
    setStartMinute('00');
    setEndHour('12');
    setEndMinute('00');
    setError(null);
  }, [visible]);

  const start = `${startHour}:${startMinute}`;
  const end = `${endHour}:${endMinute}`;

  const handleStartNext = () => {
    // El fin arranca 60 minutos después del inicio.
    const proposed = timeToMinutes(start) + 60;
    const capped = Math.min(proposed, 24 * 60 - 1);
    const next = minutesToTime(capped);
    setEndHour(next.slice(0, 2));
    setEndMinute(next.slice(3, 5));
    setError(null);
    setPhase('end');
  };

  const handleConfirm = () => {
    if (timeToMinutes(end) <= timeToMinutes(start)) {
      setError('La hora de fin tiene que ser posterior a la de inicio.');
      return;
    }
    const range = `${start}-${end}`;
    if (existingRanges.includes(range)) {
      setError('Este horario ya está agregado.');
      return;
    }
    const overlapping = existingRanges.find((other) => rangesOverlap(range, other));
    if (overlapping) {
      setError(`Este horario se superpone con ${overlapping}.`);
      return;
    }
    onSelect(range);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>
            {phase === 'start' ? '¿Desde qué hora?' : `¿Hasta qué hora? (desde ${start})`}
          </Text>
          <Text style={styles.preview}>{phase === 'start' ? start : end}</Text>

          {phase === 'start' ? (
            <TimeWheel
              hour={startHour}
              minute={startMinute}
              onChangeHour={setStartHour}
              onChangeMinute={setStartMinute}
              minutes={minutes}
            />
          ) : (
            <TimeWheel
              hour={endHour}
              minute={endMinute}
              onChangeHour={setEndHour}
              onChangeMinute={setEndMinute}
              minutes={minutes}
              minTime={start}
            />
          )}

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <Text style={styles.helper}>Tocá o desplazá para elegir. Los minutos van de 5 en 5.</Text>

          <View style={styles.actions}>
            <Pressable
              style={[styles.button, styles.cancelButton]}
              onPress={phase === 'start' ? onClose : () => setPhase('start')}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>{phase === 'start' ? 'Cancelar' : 'Volver'}</Text>
            </Pressable>
            <Pressable
              style={[styles.button, styles.confirmButton]}
              onPress={phase === 'start' ? handleStartNext : handleConfirm}
              accessibilityRole="button"
            >
              <Text style={styles.confirmText}>{phase === 'start' ? 'Siguiente' : 'Agregar'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    color: Colors.textLight,
    textAlign: 'center',
    marginTop: 4,
  },
  preview: {
    fontSize: 40,
    fontWeight: '800',
    color: Colors.primary,
    textAlign: 'center',
    marginVertical: 8,
  },
  columns: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  column: {
    flex: 1,
  },
  columnLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textLight,
    textAlign: 'center',
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  columnContent: {
    paddingVertical: ITEM_HEIGHT,
  },
  wheel: {
    // Alto fijo: 5 filas visibles, el resto se alcanza deslizando.
    height: WHEEL_HEIGHT,
  },
  item: {
    height: ITEM_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  itemActive: {
    backgroundColor: Colors.primary + '22',
  },
  itemDisabled: {
    opacity: 0.3,
  },
  itemText: {
    fontSize: 20,
    color: Colors.text,
  },
  itemTextActive: {
    color: Colors.primary,
    fontWeight: '800',
  },
  helper: {
    fontSize: 12,
    color: Colors.textLight,
    textAlign: 'center',
    marginTop: 12,
  },
  errorText: {
    fontSize: 13,
    color: Colors.danger,
    textAlign: 'center',
    marginTop: 10,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 18,
  },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButton: {
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cancelText: {
    color: Colors.text,
    fontWeight: '600',
  },
  confirmButton: {
    backgroundColor: Colors.primary,
  },
  confirmText: {
    color: Colors.white,
    fontWeight: '700',
  },
});
