import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '@/constants/colors';
import { formatDateAR } from '@/utils/date';
import { DatePickerModal } from '@/components/DatePickerModal';
import { Calendar as CalendarIcon, X } from '@/components/SmartIcons';

/**
 * Campo de fecha con calendario táctil.
 *
 * La persona ve `DD/MM/AAAA` (formato argentino) y elige el día en un
 * calendario: no hay forma de tipear una fecha mal, ni de escribir un
 * `31/02` o un `2026-2-3`.
 *
 * Internamente el valor siempre es ISO (`YYYY-MM-DD`), que es lo que
 * entiende el backend.
 */

export type DateFieldProps = {
  /** Valor en ISO (`YYYY-MM-DD`). */
  value?: string | null;
  /** Recibe la fecha elegida en ISO. */
  onChange: (isoDate: string) => void;
  /** Etiqueta del campo. */
  label?: string;
  /** Mensaje de error (muestra el borde en rojo). */
  error?: string;
  /** Texto de ayuda debajo del campo. */
  helper?: string;
  /** Texto cuando no hay fecha. */
  placeholder?: string;
  /** ¿Permite elegir días pasados? (por defecto no). */
  allowPast?: boolean;
  /** Icono a la izquierda. Por defecto el calendario. */
  icon?: React.ReactNode;
  /** Estilo extra del contenedor. */
  style?: any;
};

export function DateField({
  value,
  onChange,
  label,
  error,
  helper,
  placeholder = 'DD/MM/AAAA',
  allowPast = false,
  icon,
  style,
}: DateFieldProps) {
  const [pickerVisible, setPickerVisible] = useState(false);

  const text = formatDateAR(value);
  const hasValue = !!text;

  const handleSelect = (iso: string) => {
    onChange(iso);
  };

  const clear = () => {
    onChange('');
  };

  return (
    <View style={style}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <Pressable
        onPress={() => setPickerVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${text || 'sin fecha'}` : 'Elegir fecha'}
        accessibilityHint="Abre el calendario para elegir el día"
        style={({ pressed }) => [
          styles.container,
          error ? styles.containerError : null,
          pressed ? styles.containerPressed : null,
        ]}
      >
        <View style={styles.iconSlot}>
          {icon ?? <CalendarIcon size={20} color={Colors.textLight} />}
        </View>
        <Text
          style={[styles.value, !hasValue ? styles.valuePlaceholder : null]}
          numberOfLines={1}
        >
          {hasValue ? text : placeholder}
        </Text>
        {hasValue ? (
          <Pressable
            onPress={clear}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Limpiar fecha"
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

      <DatePickerModal
        visible={pickerVisible}
        onClose={() => setPickerVisible(false)}
        value={value ?? null}
        mode="single"
        disablePast={!allowPast}
        onSelect={handleSelect}
        title={label ? `Elegir ${label.toLowerCase()}` : 'Elegir fecha'}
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
