import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '@/constants/colors';
import { TimePickerModal } from '@/components/TimePickerModal';
import { Clock, X } from '@/components/SmartIcons';

/**
 * Campo de hora con selector táctil.
 *
 * Igual que `DateField` (que es un botón y no un input ⇒ "no se puede
 * escribir una fecha mal"), acá la hora **no se tipea**: se elige de una
 * lista. Se elimina de raíz la clase de errores que más se colaban:
 * `10:00-2:00`, `25:00`, `10.00-12.00`, `10:00–12:00` (en dash), etc.
 *
 * El valor es siempre `HH:MM` (24 h), que es lo que espera el backend.
 */

export type TimeFieldProps = {
  /** Valor en `HH:MM`. */
  value?: string | null;
  /** Recibe la hora elegida en `HH:MM`. */
  onChange: (time: string) => void;
  /** Etiqueta del campo. */
  label?: string;
  /** Mensaje de error (muestra el borde en rojo). */
  error?: string;
  /** Texto de ayuda debajo del campo. */
  helper?: string;
  /** Texto cuando no hay hora. */
  placeholder?: string;
  /** Título del modal. */
  pickerTitle?: string;
  /** Paso de los minutos (por defecto 5). */
  step?: number;
  /** Hora mínima seleccionable (`HH:MM`). */
  minTime?: string;
  /** Hora máxima seleccionable (`HH:MM`). */
  maxTime?: string;
  /** ¿Permite limpiar el valor con la X? */
  clearable?: boolean;
  /** Estilo extra del contenedor. */
  style?: any;
};

export function TimeField({
  value,
  onChange,
  label,
  error,
  helper,
  placeholder = 'HH:MM',
  pickerTitle,
  step = 5,
  minTime,
  maxTime,
  clearable = true,
  style,
}: TimeFieldProps) {
  const [pickerVisible, setPickerVisible] = useState(false);

  const text = String(value ?? '').trim();
  const hasValue = /^\d{2}:\d{2}$/.test(text);

  return (
    <View style={style}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <Pressable
        onPress={() => setPickerVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${hasValue ? text : 'sin hora'}` : 'Elegir hora'}
        accessibilityHint="Abre el selector para elegir la hora"
        style={({ pressed }) => [
          styles.container,
          error ? styles.containerError : null,
          pressed ? styles.containerPressed : null,
        ]}
      >
        <View style={styles.iconSlot}>
          <Clock size={20} color={Colors.textLight} />
        </View>
        <Text style={[styles.value, !hasValue ? styles.valuePlaceholder : null]} numberOfLines={1}>
          {hasValue ? text : placeholder}
        </Text>
        {hasValue && clearable ? (
          <Pressable
            onPress={() => onChange('')}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Limpiar hora"
          >
            <X size={18} color={Colors.textLight} />
          </Pressable>
        ) : null}
      </Pressable>

      {error ? (
        <Text style={styles.errorText} selectable>
          {error}
        </Text>
      ) : helper ? (
        <Text style={styles.helperText}>{helper}</Text>
      ) : null}

      <TimePickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        value={value ?? null}
        onSelect={onChange}
        title={pickerTitle ?? (label ? `Elegir ${label.toLowerCase()}` : 'Elegir hora')}
        step={step}
        minTime={minTime}
        maxTime={maxTime}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 8,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  containerPressed: {
    borderColor: Colors.primary,
  },
  containerError: {
    borderColor: Colors.danger,
  },
  iconSlot: {
    width: 24,
    alignItems: 'center',
  },
  value: {
    flex: 1,
    fontSize: 16,
    color: Colors.text,
  },
  valuePlaceholder: {
    color: Colors.textLight,
  },
  errorText: {
    fontSize: 12,
    color: Colors.danger,
    marginTop: 6,
  },
  helperText: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 6,
  },
});
