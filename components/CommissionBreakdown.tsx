import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Colors } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';
import {
  APP_COMMISSION_REASON,
  DEFAULT_APP_COMMISSION_RATE,
  MARKETPLACE_COMMISSION_REASON,
  MARKETPLACE_COMMISSION_RATE,
  calculateCommissions,
  formatRate,
} from '@/constants/commissions';
import { apiRequest } from '@/utils/api';

/**
 * Caja de "cuánto vas a cobrar" (2026-12-04, pedido de Mati).
 *
 * Va junto al campo de precio del flow de creación y también en el paso de
 * revisión, para que nadie se entere de las comisiones recién después de
 * publicar.
 *
 * Muestra:
 *   · el precio que puso la persona,
 *   · la comisión de la app (2%) y de qué deviene,
 *   · la comisión de Mercado Pago (4%) y de qué deviene,
 *   · el total de comisiones y lo que queda.
 *
 * La comisión de la app se LEE del backend (`GET /api/settings/commission`),
 * porque el admin puede cambiarla: mostrar un número fijo mentiría.
 */
export function CommissionBreakdown({
  price,
  isFree,
  compact = false,
}: {
  price: number | string | undefined | null;
  /** Si el ítem es gratuito, no hay comisiones que mostrar. */
  isFree?: boolean;
  /** Versión corta (para la revisión). */
  compact?: boolean;
}) {
  const [appRate, setAppRate] = useState(DEFAULT_APP_COMMISSION_RATE);

  useEffect(() => {
    let cancelled = false;
    apiRequest<any>('/api/settings/commission', { method: 'GET' })
      .then((data) => {
        if (cancelled) return;
        const rate = Number(data?.commission_rate);
        if (Number.isFinite(rate) && rate >= 0 && rate <= 1) {
          setAppRate(rate);
        }
      })
      .catch(() => {
        // Si el endpoint no responde, se muestra el valor por defecto (2%).
        // No se rompe el flujo por esto.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (isFree) {
    return (
      <View style={styles.box}>
        <Text style={styles.boxTitle}>Sin comisiones</Text>
        <Text style={styles.freeText}>
          Este {compact ? 'ítem' : 'action'} es gratuito: no hay comisión ni de la app ni de Mercado Pago.
        </Text>
      </View>
    );
  }

  const breakdown = calculateCommissions(price, appRate);

  if (breakdown.gross <= 0) {
    return (
      <View style={styles.box}>
        <Text style={styles.boxTitle}>Vas a recibir</Text>
        <Text style={styles.emptyText}>
          Poné un precio y te mostramos cuánto queda después de las comisiones.
        </Text>
        <View style={styles.rates}>
          <Text style={styles.rateLine}>
            App {formatRate(appRate)} · Mercado Pago {formatRate(MARKETPLACE_COMMISSION_RATE)}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.box} accessibilityLabel={`Vas a recibir ${formatPrice(breakdown.net)}`}>
      <Text style={styles.boxTitle}>Vas a recibir</Text>
      <Text style={styles.netAmount}>{formatPrice(breakdown.net)}</Text>

      <View style={styles.divider} />

      <View style={styles.row}>
        <Text style={styles.rowLabel}>Precio que pusiste</Text>
        <Text style={styles.rowValue}>{formatPrice(breakdown.gross)}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>Comisión de la app ({formatRate(appRate)})</Text>
        <Text style={styles.rowValue}>− {formatPrice(breakdown.appFee)}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>Comisión de Mercado Pago ({formatRate(MARKETPLACE_COMMISSION_RATE)})</Text>
        <Text style={styles.rowValue}>− {formatPrice(breakdown.marketplaceFee)}</Text>
      </View>

      <View style={styles.divider} />

      <View style={styles.row}>
        <Text style={styles.totalLabel}>Total de comisiones ({formatRate(breakdown.totalRate)})</Text>
        <Text style={styles.totalValue}>− {formatPrice(breakdown.totalFees)}</Text>
      </View>

      {!compact ? (
        <View style={styles.reasons}>
          <Text style={styles.reasonText}>{APP_COMMISSION_REASON}</Text>
          <Text style={styles.reasonText}>{MARKETPLACE_COMMISSION_REASON}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 16,
    marginTop: 12,
  },
  boxTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textLight,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  netAmount: {
    fontSize: 28,
    fontWeight: '800',
    color: Colors.primary,
    marginTop: 4,
  },
  emptyText: {
    fontSize: 13,
    color: Colors.textLight,
    marginTop: 6,
  },
  freeText: {
    fontSize: 13,
    color: Colors.text,
    marginTop: 6,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.border,
    marginVertical: 10,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 6,
  },
  rowLabel: {
    flex: 1,
    fontSize: 13,
    color: Colors.text,
  },
  rowValue: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text,
  },
  totalLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
  },
  totalValue: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.danger,
  },
  reasons: {
    marginTop: 10,
    gap: 4,
  },
  reasonText: {
    fontSize: 11,
    color: Colors.textLight,
    lineHeight: 16,
  },
  rates: {
    marginTop: 10,
  },
  rateLine: {
    fontSize: 12,
    color: Colors.textLight,
  },
});
