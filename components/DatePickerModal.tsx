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
              onPress={() =>
                setCurrentMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1))
              }
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Mes anterior"
            >
              <ChevronLeft size={24} color={Colors.primary} />
            </TouchableOpacity>
            <Text style={styles.monthLabel} accessibilityRole="header">
              {MONTHS_ES[currentMonth.getMonth()]} {currentMonth.getFullYear()}
            </Text>
            <TouchableOpacity
              onPress={() =>
                setCurrentMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1))
              }
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Mes siguiente"
            >
              <ChevronRight size={24} color={Colors.primary} />
            </TouchableOpacity>
          </View>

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
    backgroundColor: Colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '85%',
    minHeight: 460,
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
    backgroundColor: Colors.primary + '15',
    borderRadius: 8,
  },
  nightsValue: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.primary,
  },
  nightsLabel: {
    fontSize: 10,
    color: Colors.primary,
    marginTop: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  monthLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    flex: 1,
    textAlign: 'center',
  },
  weekdays: {
    flexDirection: 'row',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  weekday: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 12,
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
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  dayToday: {
    borderWidth: 2,
    borderColor: Colors.primary,
  },
  daySelected: {
    backgroundColor: Colors.primary,
  },
  dayInRange: {
    backgroundColor: Colors.primary + '20',
  },
  dayPast: {
    opacity: 0.3,
  },
  dayOtherMonth: {
    opacity: 0.3,
  },
  dayText: {
    fontSize: 15,
    color: Colors.text,
  },
  dayTextToday: {
    fontWeight: '700',
  },
  dayTextSelected: {
    color: Colors.white,
    fontWeight: '700',
  },
  dayTextOtherMonth: {
    color: Colors.textLight,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 16,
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
