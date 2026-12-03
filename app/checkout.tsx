import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Colors } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';
import { apiRequest } from '@/utils/api';
import { formatDateAR, nightsBetween as nightsBetweenIso } from '@/utils/date';
import { useCalendar } from '@/hooks/calendar-store';
import { useProducts } from '@/hooks/products-store';
import { useUser } from '@/hooks/user-store';
import { TouchableScale } from '@/components/TouchableScale';
import {
  ArrowLeft,
  Calendar,
  CheckCircle,
  Clock,
  CreditCard,
  Home,
  Info,
  MapPin,
  Shield,
  ShoppingBag,
  Sparkles,
  Users,
} from '@/components/SmartIcons';

/**
 * Checkout unificado: la única pantalla de pago de la app.
 *
 * Sirve para los cuatro tipos de compra/reserva:
 *  - evento     → `?type=event&id=<id>&qty=<n>`
 *  - servicio   → `?type=service&id=<id>&date=<YYYY-MM-DD>&time=<HH:MM>`
 *  - producto   → `?type=product&id=<id>&qty=<n>`
 *  - alojamiento→ `?type=lodging&id=<id>&checkIn=<fecha>&checkOut=<fecha>&guests=<n>`
 *
 * También entra desde los carritos: `?cart=events` y `?cart=products`.
 *
 * El precio y el proveedor los pone el backend (la base manda): acá sólo se
 * muestra el resumen y se crea la reserva.
 */

type CheckoutItemType = 'event' | 'service' | 'product' | 'lodging';

type CheckoutItem = {
  type: CheckoutItemType;
  id: string;
  title: string;
  subtitle?: string;
  unitPrice: number;
  quantity: number;
  quantityLabel: string;
  date?: string;
  endDate?: string;
  time?: string;
  location?: string;
  providerName?: string;
  guests?: number;
};

type CreatedReservation = {
  id: string;
  item: CheckoutItem;
  totalPrice: number;
};

const TYPE_META: Record<
  CheckoutItemType,
  { label: string; plural: string; singular: string; endpoint: string }
> = {
  event: {
    label: 'Evento',
    plural: 'lugares',
    singular: 'lugar',
    endpoint: '/api/events',
  },
  service: {
    label: 'Servicio',
    plural: 'turnos',
    singular: 'turno',
    endpoint: '/api/services',
  },
  product: {
    label: 'Producto',
    plural: 'unidades',
    singular: 'unidad',
    endpoint: '/api/products',
  },
  lodging: {
    label: 'Alojamiento',
    plural: 'noches',
    singular: 'noche',
    endpoint: '/api/lodging',
  },
};

/** Noches entre dos fechas `YYYY-MM-DD`. */
function nightsBetween(checkIn?: string, checkOut?: string): number {
  return nightsBetweenIso(checkIn, checkOut);
}

/** Fecha en formato argentino (`DD/MM/AAAA`). */
function formatDate(value?: string): string {
  return formatDateAR(value);
}

export default function CheckoutScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    type?: string;
    id?: string;
    qty?: string;
    date?: string;
    endDate?: string;
    time?: string;
    guests?: string;
    cart?: string;
  }>();

  const { currentUser } = useUser();
  const {
    cart,
    clearCart,
    reservations,
    refreshReservations,
    checkoutReservation,
    createUnifiedReservation,
  } = useCalendar();
  const { cart: productCart, clearCart: clearProductCart } = useProducts();

  const [items, setItems] = useState<CheckoutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedReservation[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  const pollCount = useRef(0);

  const requestedQty = Math.max(1, parseInt(String(params.qty ?? '1'), 10) || 1);
  const requestedGuests = Math.max(1, parseInt(String(params.guests ?? '1'), 10) || 1);

  // ── Resolver los ítems ──────────────────────────────────────────────────
  const loadItems = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    try {
      // ── Carrito de reservas (eventos) ────────────────────────────────
      if (params.cart === 'events') {
        const list: CheckoutItem[] = cart.map((entry) => ({
          type: 'event',
          id: entry.eventId,
          title: entry.event?.title ?? 'Evento',
          subtitle: entry.event?.provider?.name,
          unitPrice: Number(entry.event?.price ?? 0),
          quantity: entry.numberOfSpots ?? 1,
          quantityLabel: TYPE_META.event.plural,
          date: entry.event?.date,
          time: entry.event?.startTime,
          location: entry.event?.location,
        }));
        setItems(list);
        if (!list.length) setLoadError('Tu carrito de reservas está vacío.');
        return;
      }

      // ── Carrito de productos ──────────────────────────────────────────
      if (params.cart === 'products') {
        const list: CheckoutItem[] = productCart.map((entry) => ({
          type: 'product',
          id: entry.id,
          title: entry.product?.title ?? 'Producto',
          subtitle: entry.product?.providerName,
          unitPrice: Number(entry.product?.price ?? 0),
          quantity: entry.quantity ?? 1,
          quantityLabel: TYPE_META.product.plural,
        }));
        setItems(list);
        if (!list.length) setLoadError('Tu carrito de productos está vacío.');
        return;
      }

      // ── Ítem único ────────────────────────────────────────────────────
      const type = String(params.type ?? '') as CheckoutItemType;
      const id = String(params.id ?? '');
      if (!TYPE_META[type] || !id) {
        setLoadError('No encontramos qué querés reservar.');
        return;
      }

      const raw = await apiRequest<any>(`${TYPE_META[type].endpoint}/${id}`);
      if (!raw) {
        setLoadError('El ítem que buscás ya no está disponible.');
        return;
      }

      const meta = TYPE_META[type];
      let item: CheckoutItem;

      if (type === 'event') {
        item = {
          type,
          id: String(raw.id ?? id),
          title: raw.title ?? 'Evento',
          subtitle: raw.provider_name ?? raw.provider?.name,
          unitPrice: Number(raw.price ?? 0),
          quantity: requestedQty,
          quantityLabel: meta.plural,
          date: raw.date,
          time: raw.startTime ?? raw.start_time,
          location: raw.location,
        };
      } else if (type === 'service') {
        if (!params.date) {
          setLoadError('Elegí la fecha del turno que querés reservar.');
          return;
        }
        item = {
          type,
          id: String(raw.id ?? id),
          title: raw.title ?? 'Servicio',
          subtitle: raw.provider_name ?? raw.provider?.name,
          unitPrice: Number(raw.price ?? 0),
          quantity: requestedQty,
          quantityLabel: meta.plural,
          date: params.date,
          time: params.time,
          location: raw.location,
        };
      } else if (type === 'product') {
        item = {
          type,
          id: String(raw.id ?? id),
          title: raw.title ?? 'Producto',
          subtitle: raw.provider_name ?? raw.provider?.name,
          unitPrice: Number(raw.price ?? 0),
          quantity: requestedQty,
          quantityLabel: meta.plural,
        };
      } else {
        const checkIn = params.date;
        const checkOut = params.endDate;
        const nights = nightsBetween(checkIn, checkOut);
        if (!checkIn || !checkOut || nights <= 0) {
          setLoadError('Elegí unas fechas válidas: el check-out tiene que ser posterior al check-in.');
          return;
        }
        item = {
          type,
          id: String(raw.id ?? id),
          title: raw.title ?? 'Alojamiento',
          subtitle: raw.host_name ?? raw.host?.name,
          unitPrice: Number(raw.pricePerNight ?? raw.price_per_night ?? 0),
          quantity: nights,
          quantityLabel: meta.plural,
          date: checkIn,
          endDate: checkOut,
          location: raw.location,
          guests: requestedGuests,
        };
      }

      setItems([item]);
    } catch (error: any) {
      setLoadError(error?.message || 'No pudimos cargar la información del ítem.');
    } finally {
      setLoading(false);
    }
  }, [
    cart,
    params.cart,
    params.type,
    params.id,
    params.date,
    params.endDate,
    params.time,
    params.guests,
    productCart,
    requestedGuests,
    requestedQty,
  ]);

  useEffect(() => {
    loadItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.type, params.id, params.cart, params.date, params.endDate]);

  // ── Total ──────────────────────────────────────────────────────────────
  const total = useMemo(
    () => items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [items]
  );

  // ── Estado de cada reserva creada ──────────────────────────────────────
  const statusOf = useCallback(
    (reservationId: string) => reservations.find((r) => r.id === String(reservationId))?.status,
    [reservations]
  );

  // Espera activa: cuando el proveedor aprueba, se habilita el botón de pago.
  useEffect(() => {
    if (!created.length) return;
    const waiting = created.some((entry) => {
      const status = statusOf(entry.id);
      return !status || status === 'pending';
    });
    if (!waiting || pollCount.current >= 30) return;

    const timer = setInterval(() => {
      pollCount.current += 1;
      refreshReservations().catch(() => undefined);
    }, 6000);

    return () => clearInterval(timer);
  }, [created, statusOf, refreshReservations]);

  // ── Crear la(s) reserva(s) ─────────────────────────────────────────────
  const handleConfirm = async () => {
    if (!currentUser) {
      Alert.alert('Inicia sesión', 'Necesitás iniciar sesión para reservar.');
      router.push('/login');
      return;
    }
    if (!items.length) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const createdList: CreatedReservation[] = [];

      for (const item of items) {
        // El store arma el body según el tipo de ítem (el precio y el
        // proveedor los pone el backend).
        const result = await createUnifiedReservation({
          type: item.type,
          id: item.id,
          quantity: item.quantity,
          date: item.date,
          endDate: item.endDate,
          time: item.time,
          guests: item.guests,
          notes:
            item.type === 'lodging'
              ? `${item.guests ?? 1} ${(item.guests ?? 1) === 1 ? 'huésped' : 'huéspedes'}`
              : undefined,
        });

        createdList.push({
          id: String(result?.id ?? ''),
          item,
          totalPrice: Number(result?.totalPrice ?? item.unitPrice * item.quantity),
        });
      }

      setCreated(createdList);
      pollCount.current = 0;

      // El carrito ya se transformó en reservas: lo vaciamos.
      if (params.cart === 'events') await clearCart();
      if (params.cart === 'products') clearProductCart();

      await refreshReservations().catch(() => undefined);
    } catch (error: any) {
      setSubmitError(error?.message || 'No se pudo completar la reserva.');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Pago con MercadoPago ───────────────────────────────────────────────
  const handlePay = async (reservationId: string) => {
    setPayingId(reservationId);
    try {
      const result: any = await checkoutReservation(reservationId);
      const url = result?.init_point || result?.checkout_url;
      if (!url) {
        Alert.alert(
          'Sin link de pago',
          'No se pudo generar el link de MercadoPago. Intentá de nuevo en un momento.'
        );
        return;
      }
      await Linking.openURL(url);
    } catch (error: any) {
      Alert.alert(
        'No se pudo iniciar el pago',
        error?.message || 'Intentá de nuevo en un momento.'
      );
    } finally {
      setPayingId(null);
    }
  };

  const renderItem = (item: CheckoutItem) => (
    <View key={`${item.type}-${item.id}`} style={styles.itemCard}>
      <View style={styles.itemHeader}>
        <View style={styles.itemIcon}>
          {item.type === 'event' ? (
            <Calendar size={20} color={Colors.text} />
          ) : item.type === 'service' ? (
            <Sparkles size={20} color={Colors.text} />
          ) : item.type === 'product' ? (
            <ShoppingBag size={20} color={Colors.text} />
          ) : (
            <Home size={20} color={Colors.text} />
          )}
        </View>
        <View style={styles.itemInfo}>
          <Text style={styles.itemType}>{TYPE_META[item.type].label}</Text>
          <Text style={styles.itemTitle} numberOfLines={2}>
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text style={styles.itemSubtitle} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}
        </View>
        <Text style={styles.itemPrice}>{formatPrice(item.unitPrice * item.quantity)}</Text>
      </View>

      <View style={styles.itemMeta}>
        {item.date ? (
          <View style={styles.metaRow}>
            <Calendar size={14} color={Colors.textMuted} />
            <Text style={styles.metaText}>
              {formatDate(item.date)}
              {item.endDate ? ` → ${formatDate(item.endDate)}` : ''}
              {item.time ? ` · ${item.time}` : ''}
            </Text>
          </View>
        ) : null}
        {item.location ? (
          <View style={styles.metaRow}>
            <MapPin size={14} color={Colors.textMuted} />
            <Text style={styles.metaText} numberOfLines={1}>
              {item.location}
            </Text>
          </View>
        ) : null}
        <View style={styles.metaRow}>
          <Users size={14} color={Colors.textMuted} />
          <Text style={styles.metaText}>
            {item.quantity}{' '}
            {item.quantity === 1 ? TYPE_META[item.type].singular : TYPE_META[item.type].plural}
            {item.guests ? ` · ${item.guests} huéspedes` : ''}
          </Text>
        </View>
      </View>
    </View>
  );

  const renderCreated = (entry: CreatedReservation) => {
    const status = statusOf(entry.id);
    const canPay = status === 'approved';

    return (
      <View key={entry.id} style={styles.itemCard}>
        <View style={styles.itemHeader}>
          <View style={styles.itemIcon}>
            <CheckCircle size={20} color={canPay ? Colors.successText : Colors.warning} />
          </View>
          <View style={styles.itemInfo}>
            <Text style={styles.itemType}>{TYPE_META[entry.item.type].label}</Text>
            <Text style={styles.itemTitle} numberOfLines={2}>
              {entry.item.title}
            </Text>
            <Text style={styles.itemSubtitle}>
              {status === 'approved'
                ? 'Aprobada · lista para pagar'
                : status === 'confirmed'
                  ? 'Confirmada'
                  : 'Esperando aprobación del proveedor'}
            </Text>
          </View>
          <Text style={styles.itemPrice}>{formatPrice(entry.totalPrice)}</Text>
        </View>

        {canPay ? (
          <TouchableScale
            style={styles.payButton}
            onPress={() => handlePay(entry.id)}
            disabled={payingId === entry.id}
          >
            <View style={styles.buttonRow}>
              {payingId === entry.id ? (
                <ActivityIndicator size="small" color={Colors.textOnGold} />
              ) : (
                <>
                  <CreditCard size={18} color={Colors.textOnGold} />
                  <Text style={styles.payButtonText}>Pagar con MercadoPago</Text>
                </>
              )}
            </View>
          </TouchableScale>
        ) : null}
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <ArrowLeft size={22} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Checkout</Text>
        <View style={styles.backButton} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={Colors.gold} />
            <Text style={styles.loadingText}>Cargando tu pedido…</Text>
          </View>
        ) : loadError ? (
          <View style={styles.errorCard}>
            <Info size={24} color={Colors.danger} />
            <Text style={styles.errorTitle}>No pudimos preparar el checkout</Text>
            <Text style={styles.errorText}>{loadError}</Text>
            <TouchableScale style={styles.secondaryButton} onPress={loadItems}>
              <Text style={styles.secondaryButtonText}>Reintentar</Text>
            </TouchableScale>
            <TouchableScale style={styles.linkButton} onPress={() => router.back()}>
              <Text style={styles.linkButtonText}>Volver</Text>
            </TouchableScale>
          </View>
        ) : created.length ? (
          <>
            <View style={styles.successCard}>
              <CheckCircle size={28} color={Colors.successText} />
              <Text style={styles.successTitle}>¡Solicitud enviada!</Text>
              <Text style={styles.successText}>
                El proveedor tiene que aprobar tu reserva. Cuando lo haga te enviamos el link de pago
                por email (y te lo dejamos acá abajo para pagar).
              </Text>
            </View>

            {created.map(renderCreated)}

            <TouchableScale
              style={styles.primaryButton}
              onPress={() => router.push('/calendar')}
            >
              <Text style={styles.primaryButtonText}>Ver mis reservas</Text>
            </TouchableScale>
            <TouchableScale style={styles.linkButton} onPress={() => router.back()}>
              <Text style={styles.linkButtonText}>Seguir explorando</Text>
            </TouchableScale>
          </>
        ) : (
          <>
            <Text style={styles.sectionTitle}>Tu pedido</Text>
            {items.map(renderItem)}

            <View style={styles.totalCard}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue}>{formatPrice(total)}</Text>
            </View>

            <View style={styles.infoCard}>
              <Shield size={20} color={Colors.gold} />
              <View style={styles.infoTextWrap}>
                <Text style={styles.infoTitle}>Pago seguro con MercadoPago</Text>
                <Text style={styles.infoText}>
                  Tu solicitud queda pendiente de aprobación del proveedor. Cuando la aprueba te
                  mandamos el link de pago por email. Los datos del pago los maneja MercadoPago:
                  la app nunca ve tu tarjeta.
                </Text>
              </View>
            </View>

            {submitError ? (
              <View style={styles.errorCard}>
                <Info size={22} color={Colors.danger} />
                <Text style={styles.errorText}>{submitError}</Text>
              </View>
            ) : null}

            <TouchableScale
              style={[styles.primaryButton, submitting && styles.primaryButtonDisabled]}
              onPress={handleConfirm}
              disabled={submitting || !items.length}
            >
              <View style={styles.buttonRow}>
                {submitting ? (
                  <ActivityIndicator size="small" color={Colors.textOnGold} />
                ) : (
                  <>
                    <CreditCard size={20} color={Colors.textOnGold} />
                    <Text style={styles.primaryButtonText}>Confirmar y pagar</Text>
                  </>
                )}
              </View>
            </TouchableScale>

            <View style={styles.footerNote}>
              <Clock size={14} color={Colors.textMuted} />
              <Text style={styles.footerNoteText}>
                Te avisamos por email y por notificación cuando tu reserva sea aprobada.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
  },
  content: {
    padding: 16,
  },
  centered: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    color: Colors.textLight,
    fontSize: 14,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 12,
  },
  itemCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  itemIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.surfaceStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  itemInfo: {
    flex: 1,
    paddingRight: 8,
  },
  itemType: {
    fontSize: 11,
    fontWeight: '700',
    // `Colors.primaryDark` (#357188) daba 2.6:1 sobre la superficie night sky
    // (falla WCAG AA). `Colors.clay` es el tono legible de la app.
    color: Colors.clay,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  itemTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.clay,
    marginTop: 2,
  },
  itemSubtitle: {
    fontSize: 13,
    // `Colors.secondary` (#8f8b80) daba 4.15:1 (falla AA por poco).
    color: Colors.textMuted,
    marginTop: 2,
  },
  itemPrice: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.gold,
  },
  itemMeta: {
    marginTop: 12,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  metaText: {
    fontSize: 13,
    color: Colors.textLight,
    flex: 1,
  },
  totalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // El card del total era `Colors.primary` (#16293a) sobre una superficie
    // night sky: 1.05:1 (el card no se veía). Ahora es vidrio con borde.
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  totalLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textLight,
  },
  totalValue: {
    fontSize: 22,
    fontWeight: '800',
    color: Colors.gold,
  },
  infoCard: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: Colors.panel,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 20,
  },
  infoTextWrap: {
    flex: 1,
  },
  infoTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 4,
  },
  infoText: {
    fontSize: 13,
    color: Colors.textLight,
    lineHeight: 19,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: Colors.gold,
    borderRadius: 14,
    paddingVertical: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  primaryButtonDisabled: {
    opacity: 0.6,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
  secondaryButton: {
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  linkButton: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  linkButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textLight,
  },
  payButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.gold,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 12,
  },
  payButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
  successCard: {
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.panel,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: Colors.success,
    marginBottom: 16,
  },
  successTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: Colors.text,
  },
  successText: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorCard: {
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.panel,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: Colors.danger,
    marginBottom: 16,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
  },
  errorText: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
  },
  footerNote: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
  },
  footerNoteText: {
    fontSize: 12,
    color: Colors.textMuted,
    flexShrink: 1,
  },
});
