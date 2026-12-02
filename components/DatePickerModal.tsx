import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Colors } from '@/constants/colors';
import { formatDateAR, MONTHS_ES, WEEKDAYS_ES, dateFromIso, toIsoDate } from '@/utils/date';
import { ChevronLeft, ChevronRight } from '@/components/SmartIcons';

/**
 * Calendario táctil para elegir fechas.
 *
 * Dos modos:
 *  - simple: se elige un día (fecha de un evento, de un servicio, ...).
 *  - rango: se elige check-in y check-out (alojamiento).
 *
 * El componente habla ISO (`YYYY-MM-DD`) porque es lo que entiende el
 * backend; la persona ve el mes y los días en español, que es lo natural.
 * El largo de la semana arranca el lunes, como en Argentina.
 */

export type DatePickerMode = 'single' | 'range';

export type DatePickerModalProps = {
  visible: boolean;
  onClose: () => void;
  /** Fecha ISO inicial (`YYYY-MM-DD`). */
  value?: string | null;
  /** Check-in inicial (modo rango, ISO). */
  startDate?: string | null;
  /** Check-out inicial (modo rango, ISO). */
  endDate?: string | null;
  mode?: DatePickerMode;
  /** Título del modal. */
  title?: string;
  /** No deja elegir días anteriores a hoy. */
  disablePast?: boolean;
  /** Selecciona un día (modo simple). Devuelve la fecha en ISO. */
  onSelect?: (isoDate: string) => void;
  /** Selecciona el rango (modo rango). Devuelve check-in y check-out en ISO. */
  onSelectRange?: (startIso: string, endIso: string) => void;
};

export function DatePickerModal({
  visible,
  onClose,
  value,
  startDate,
  endDate,
  mode = 'single',
  title,
  disablePast = true,
  onSelect,
  onSelectRange,
}: DatePickerModalProps) {
  const [currentMonth, setCurrentMonth] = useState(() => {
    const initial = dateFromIso(value || startDate);
    return initial ?? new Date();
  });
  const [selected, setSelected] = useState<string | null>(value ?? null);
  const [rangeStart, setRangeStart] = useState<string | null>(startDate ?? null);
  const [rangeEnd, setRangeEnd] = useState<string | null>(endDate ?? null);

  // Cada vez que se abre el modal, se resincroniza con el valor de afuera.
  useEffect(() => {
    if (!visible) return;
    setSelected(value ?? null);
    setRangeStart(startDate ?? null);
    setRangeEnd(endDate ?? null);
    const initial = dateFromIso(value || startDate);
    if (initial) setCurrentMonth(new Date(initial.getFullYear(), initial.getMonth(), 1));
  }, [visible, value, startDate]);

  /** Días de la grilla: la semana completa que contiene el mes. */
  const calendarDays = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    // getDay() da 0 para domingo; la semana arranca el lunes.
    const offset = (firstDay.getDay() + 6) % 7;
    const start = new Date(year, month, 1 - offset);

    const days: Date[] = [];
    const current = new Date(start);
    while (current <= lastDay) {
      days.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    // Complete la última semana para que la grilla quede rectangular.
    while (days.length % 7 !== 0) {
      days.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    return days;
  }, [currentMonth]);

  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  const nights = useMemo(() => {
    if (!rangeStart || !rangeEnd) return 0;
    const start = dateFromIso(rangeStart);
    const end = dateFromIso(rangeEnd);
    if (!start || !end) return 0;
    return Math.max(0, Math.round((end.getTime() - start.getTime()) / 86400000));
  }, [rangeStart, rangeEnd]);

  const handleDayPress = (day: Date) => {
    const iso = toIsoDate(day);

    if (mode === 'single') {
      setSelected(iso);
      return;
    }

    // Modo rango: el primer toque define el check-in, el segundo el check-out.
    if (!rangeStart || (rangeStart && rangeEnd)) {
      setRangeStart(iso);
      setRangeEnd(null);
      return;
    }
    if (iso <= rangeStart) {
      setRangeStart(iso);
      setRangeEnd(null);
      return;
    }
    setRangeEnd(iso);
  };

  const handleConfirm = () => {
    if (mode === 'single') {
      if (!selected) return;
      onSelect?.(selected);
    } else {
      if (!rangeStart || !rangeEnd) return;
      onSelectRange?.(rangeStart, rangeEnd);
    }
    onClose();
  };

  const canConfirm = mode === 'single' ? !!selected : !!(rangeStart && rangeEnd);

  const isPast = (day: Date) =>
    disablePast && day.getTime() < todayStart.getTime();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.content} onPress={(e) => e.stopPropagation()}>
          <Text style={styles.title}>
            {title ?? (mode === 'range' ? 'Seleccionar fechas' : 'Seleccionar fecha')}
          </Text>

          {mode === 'range' ? (
            <View style={styles.indicators}>
              <View style={styles.indicator}>
                <Text style={styles.indicatorLabel}>Check-in</Text>
                <Text style={styles.indicatorValue}>
                  {rangeStart ? formatDateAR(rangeStart) : 'Seleccionar'}
                </Text>
              </View>
              <View style={styles.nightsBadge}>
                <Text style={styles.nightsValue}>{nights}</Text>
                <Text style={styles.nightsLabel}>{nights === 1 ? 'noche' : 'noches'}</Text>
              </View>
              <View style={styles.indicator}>
                <Text style={styles.indicatorLabel}>Check-out</Text>
                <Text style={styles.indicatorValue}>
                  {rangeEnd ? formatDateAR(rangeEnd) : 'Seleccionar'}
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.header}>
            <TouchableOpacity
              style={styles.navButton}
              onPress={() =>
                setCurrentMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1))
              }
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Mes anterior"
            >
              <ChevronLeft size={22} color={Colors.text} />
            </TouchableOpacity>
            <View style={styles.headerCenter}>
              <Text style={styles.monthLabel} accessibilityRole="header">
                {MONTHS_ES[currentMonth.getMonth()]} {currentMonth.getFullYear()}
              </Text>
              <Text style={styles.selectedSummary} accessibilityLiveRegion="polite">
                {mode === 'single'
                  ? selected
                    ? `Elegido: ${formatDateAR(selected)}`
                    : 'Elegí un día'
                  : rangeStart
                    ? `Desde ${formatDateAR(rangeStart)}${
                        rangeEnd ? ` hasta ${formatDateAR(rangeEnd)}` : ''
                      }`
                    : 'Elegí el check-in'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.navButton}
              onPress={() =>
                setCurrentMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1))
              }
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Mes siguiente"
            >
              <ChevronRight size={22} color={Colors.text} />
            </TouchableOpacity>
          </View>

          {/* Atajo al día de hoy: en el flujo de creación casi siempre se
              quiere la fecha actual o la próxima, y antes había que buscar el
              día a mano en la grilla. */}
          <TouchableOpacity
            style={styles.todayButton}
            onPress={() => {
              const now = new Date();
              setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
              if (mode === 'single') {
                setSelected(toIsoDate(now));
              } else if (!rangeStart || rangeEnd) {
                setRangeStart(toIsoDate(now));
                setRangeEnd(null);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel="Seleccionar hoy"
          >
            <Text style={styles.todayButtonText}>Hoy</Text>
          </TouchableOpacity>

          <View style={styles.weekdays}>
            {WEEKDAYS_ES.map((day) => (
              <Text key={day} style={styles.weekday}>
                {day}
              </Text>
            ))}
          </View>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.grid}>
              {calendarDays.map((day) => {
                const iso = toIsoDate(day);
                const isToday = day.getTime() === todayStart.getTime();
                const isSelected =
                  mode === 'single'
                    ? selected === iso
                    : rangeStart === iso || rangeEnd === iso;
                const isInRange =
                  mode === 'range' &&
                  !!rangeStart &&
                  !!rangeEnd &&
                  iso > rangeStart &&
                  iso < rangeEnd;
                const isCurrentMonth = day.getMonth() === currentMonth.getMonth();
                const past = isPast(day);

                return (
                  <TouchableOpacity
                    key={iso}
                    style={[
                      styles.day,
                      isToday && styles.dayToday,
                      isInRange && styles.dayInRange,
                      isSelected && styles.daySelected,
                      !isCurrentMonth && styles.dayOtherMonth,
                      past && styles.dayPast,
                    ]}
                    onPress={() => !past && handleDayPress(day)}
                    disabled={past}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected, disabled: past }}
                    accessibilityLabel={`${day.getDate()} de ${MONTHS_ES[day.getMonth()]} de ${day.getFullYear()}`}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        isToday && styles.dayTextToday,
                        isSelected && styles.dayTextSelected,
                        !isCurrentMonth && styles.dayTextOtherMonth,
                      ]}
                    >
                      {day.getDate()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.action, styles.cancelAction]}
              onPress={onClose}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.action, styles.confirmAction, !canConfirm && styles.confirmDisabled]}
              onPress={handleConfirm}
              disabled={!canConfirm}
              accessibilityRole="button"
            >
              <Text style={styles.confirmText}>Confirmar</Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  content: {
    // Opaque a propósito: con `Colors.surface` (8% de blanco) el modal
    // dejaba ver el fondo de la app y la grilla del mes se volvía ilegible.
    backgroundColor: Colors.panel,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: '85%',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    textAlign: 'center',
    marginBottom: 16,
  },
  indicators: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    marginBottom: 16,
  },
  indicator: {
    alignItems: 'center',
    flex: 1,
  },
  indicatorLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginBottom: 4,
  },
  indicatorValue: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  nightsBadge: {
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    // `Colors.primary` es el mismo azul del panel: el badge se fundía con el
    // fondo. Ahora es vidrio sobre el panel opaco.
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
    borderRadius: 8,
  },
  nightsValue: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.clay,
  },
  nightsLabel: {
    fontSize: 10,
    color: Colors.clay,
    marginTop: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  navButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    // Antes el chevron era `Colors.primary` (#16293a) sobre un fondo oscuro:
    // prácticamente invisible. Ahora es texto claro sobre un botón de vidrio.
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  monthLabel: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.text,
    textAlign: 'center',
  },
  selectedSummary: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.clay,
    marginTop: 2,
  },
  todayButton: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 10,
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  todayButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.text,
  },
  weekdays: {
    flexDirection: 'row',
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  weekday: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  scroll: {
    flexGrow: 0,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 4,
  },
  day: {
    width: '14.28%',
    // Altura fija en vez de `aspectRatio: 1`: la grilla era un cuadrado
    // gigante que había que scrolear para llegar al botón de confirmar.
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  dayToday: {
    borderWidth: 2,
    borderColor: Colors.border,
  },
  daySelected: {
    backgroundColor: Colors.gold,
  },
  dayInRange: {
    backgroundColor: Colors.surfaceStrong,
  },
  dayPast: {
    opacity: 0.45,
  },
  dayOtherMonth: {
    opacity: 0.45,
  },
  dayText: {
    fontSize: 14,
    color: Colors.text,
  },
  dayTextToday: {
    fontWeight: '700',
  },
  dayTextSelected: {
    color: Colors.textOnGold,
    fontWeight: '700',
  },
  dayTextOtherMonth: {
    color: Colors.textLight,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 14,
  },
  action: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelAction: {
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  confirmAction: {
    backgroundColor: Colors.gold,
  },
  confirmDisabled: {
    opacity: 0.5,
  },
  confirmText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
});
