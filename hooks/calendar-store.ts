import createContextHook from '@nkzw/create-context-hook';
import { useState, useEffect, useMemo, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CalendarEvent,
  Reservation,
  ReservationStatus,
  PaymentStatus,
  CartItem,
  ReservationItemType,
  User,
  UserCalendarSettings,
} from '@/types/user';
import { useUser, normalizeUser } from '@/hooks/user-store';
import { apiRequest } from '@/utils/api';

const STORAGE_KEYS = {
  // Caché de la última respuesta real del backend (solo para arranques offline).
  EVENTS_CACHE: 'calendar_events_cache_v2',
  CART: 'calendar_cart',
  SETTINGS: 'calendar_settings',
};

const DEFAULT_SETTINGS: UserCalendarSettings = {
  isPublic: true,
  allowReservations: true,
  autoConfirmReservations: false,
  advanceBookingDays: 30,
  reminderHours: 24,
};

/** Normaliza una fila de `/api/events` al shape `CalendarEvent` del front. */
export function mapApiEvent(raw: any): CalendarEvent {
  const provider = raw?.provider
    ? normalizeUser(raw.provider)
    : normalizeUser({
        id: raw?.providerId ?? raw?.provider_id,
        name: raw?.provider_name,
        email: raw?.provider_email,
        avatar: raw?.provider_avatar,
        isServiceProvider: true,
      });

  // Días de la serie: 0 = domingo ... 6 = sábado. La API los devuelve como
  // JSON (texto) en `days_of_week`; algunos endpoints ya los dan como array.
  const rawDays = raw?.daysOfWeek ?? raw?.days_of_week;
  let daysOfWeek: number[] = [];
  if (Array.isArray(rawDays)) {
    daysOfWeek = rawDays.map((d: any) => Number(d)).filter((d: number) => Number.isInteger(d));
  } else if (typeof rawDays === 'string' && rawDays.trim()) {
    try {
      const parsed = JSON.parse(rawDays);
      if (Array.isArray(parsed)) {
        daysOfWeek = parsed.map((d: any) => Number(d)).filter((d: number) => Number.isInteger(d));
      }
    } catch {
      daysOfWeek = [];
    }
  }

  const rawParentId = raw?.parentEventId ?? raw?.parent_event_id;

  return {
    id: String(raw?.id ?? ''),
    providerId: String(raw?.providerId ?? raw?.provider_id ?? provider.id ?? ''),
    provider,
    title: raw?.title ?? '',
    description: raw?.description ?? '',
    category: raw?.category ?? 'healing',
    startTime: raw?.startTime ?? raw?.start_time ?? '',
    endTime: raw?.endTime ?? raw?.end_time ?? '',
    date: raw?.date ?? '',
    location: raw?.location ?? '',
    isOnline: Boolean(raw?.isOnline ?? raw?.is_online ?? false),
    maxParticipants: Number(raw?.maxParticipants ?? raw?.max_participants ?? 0),
    currentParticipants: Number(raw?.currentParticipants ?? raw?.current_participants ?? 0),
    price: Number(raw?.price ?? 0),
    image: raw?.image ?? undefined,
    tags: Array.isArray(raw?.tags) ? raw.tags : [],
    meetingPoint: raw?.meetingPoint ?? raw?.meeting_point ?? undefined,
    includeLocationInEmail: raw?.includeLocationInEmail ?? raw?.include_location_in_email ?? true,
    status: raw?.status ?? 'upcoming',
    // Recurrencia (2026-12-04)
    isRecurring: Boolean(raw?.isRecurring ?? raw?.is_recurring ?? false),
    recurringStartDate: raw?.recurringStartDate ?? raw?.recurring_start_date ?? null,
    recurringEndDate: raw?.recurringEndDate ?? raw?.recurring_end_date ?? null,
    daysOfWeek,
    parentEventId: rawParentId == null || rawParentId === '' ? null : String(rawParentId),
  };
}

function mapReservation(row: any, events: CalendarEvent[], currentUser: User | null): Reservation {
  const eventId = String(row?.event_id ?? row?.eventId ?? '');
  const itemType = (row?.item_type ?? (row?.event_id ? 'event' : 'reservation')) as ReservationItemType;
  const itemTitle = row?.item_title ?? row?.event_title ?? 'Reserva';
  const itemDate = row?.item_date ?? row?.event_date ?? '';
  const itemTime = row?.item_time ?? row?.event_start_time ?? '';
  const itemLocation = row?.item_location ?? row?.event_location ?? '';
  const event =
    events.find((item) => item.id === eventId) ??
    mapApiEvent({
      id: eventId,
      providerId: row?.provider_id,
      provider_name: row?.provider_name,
      title: itemTitle,
      price: row?.total_price,
      date: itemDate,
      startTime: itemTime,
      location: itemLocation,
    });

  return {
    id: String(row?.id ?? ''),
    eventId,
    event,
    itemType,
    itemTitle,
    itemDate,
    itemTime,
    itemLocation,
    userId: String(row?.user_id ?? currentUser?.id ?? ''),
    user: currentUser ?? normalizeUser({ id: row?.user_id }),
    status: (row?.status ?? 'pending') as ReservationStatus,
    numberOfSpots: Number(row?.number_of_spots ?? 1),
    totalPrice: Number(row?.total_price ?? 0),
    paymentStatus: (row?.payment_status ?? 'pending') as PaymentStatus,
    paymentMethod: row?.payment_method ?? undefined,
    createdAt: row?.created_at ?? new Date().toISOString(),
    notes: row?.notes ?? undefined,
  };
}

/**
 * Normaliza una fila de `/api/reservations/provider/:userId`.
 *
 * A diferencia de `mapReservation`, acá la reserva es de un *invitado*: el
 * `user` mapeado es el cliente que reservó, no el organizador.
 */
export function mapProviderReservation(
  row: any,
  events: CalendarEvent[]
): Reservation {
  const eventId = String(row?.event_id ?? row?.eventId ?? '');
  const itemType = (row?.item_type ?? (row?.event_id ? 'event' : 'reservation')) as ReservationItemType;
  const itemTitle = row?.item_title ?? row?.event_title ?? 'Reserva';
  const itemDate = row?.item_date ?? row?.event_date ?? '';
  const itemTime = row?.item_time ?? row?.event_start_time ?? '';
  const itemLocation = row?.item_location ?? row?.event_location ?? '';
  const event =
    events.find((item) => item.id === eventId) ??
    mapApiEvent({
      id: eventId,
      providerId: row?.provider_id,
      provider_name: row?.provider_name,
      title: itemTitle,
      price: row?.total_price,
      date: itemDate,
      startTime: itemTime,
      location: itemLocation,
    });

  return {
    id: String(row?.id ?? ''),
    eventId,
    event,
    itemType,
    itemTitle,
    itemDate,
    itemTime,
    itemLocation,
    userId: String(row?.user_id ?? ''),
    user: normalizeUser({
      id: row?.user_id,
      name: row?.user_name,
      email: row?.user_email,
    }),
    status: (row?.status ?? 'pending') as ReservationStatus,
    numberOfSpots: Number(row?.number_of_spots ?? 1),
    totalPrice: Number(row?.total_price ?? 0),
    paymentStatus: (row?.payment_status ?? 'pending') as PaymentStatus,
    paymentMethod: row?.payment_method ?? undefined,
    createdAt: row?.created_at ?? new Date().toISOString(),
    notes: row?.notes ?? undefined,
  };
}

export const [CalendarProvider, useCalendar] = createContextHook(() => {
  const { currentUser } = useUser();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [reservationRows, setReservationRows] = useState<any[]>([]);
  const [providerReservationRows, setProviderReservationRows] = useState<any[]>([]);
  const [providerReservationSummary, setProviderReservationSummary] = useState<Record<string, number>>({});
  const [cart, setCart] = useState<CartItem[]>([]);
  const [settings, setSettings] = useState<UserCalendarSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Eventos (backend real) ────────────────────────────────────────────────
  const fetchEvents = useCallback(async (): Promise<CalendarEvent[]> => {
    const data = await apiRequest<any[]>('/api/events');
    const mapped = (Array.isArray(data) ? data : []).map(mapApiEvent);
    setEvents(mapped);
    setError(null);
    AsyncStorage.setItem(STORAGE_KEYS.EVENTS_CACHE, JSON.stringify(mapped)).catch(() => {});
    return mapped;
  }, []);

  // ── Reservas del usuario (requieren JWT) ─────────────────────────────────
  const fetchReservations = useCallback(async (): Promise<any[]> => {
    if (!currentUser?.id) {
      setReservationRows([]);
      return [];
    }
    const rows = await apiRequest<any[]>(`/api/reservations/user/${currentUser.id}`, {
      auth: true,
    });
    const list = Array.isArray(rows) ? rows : [];
    setReservationRows(list);
    return list;
  }, [currentUser?.id]);

  // ── Reservas recibidas como organizador (requieren JWT) ─────────────────
  const fetchProviderReservations = useCallback(async (): Promise<any[]> => {
    if (!currentUser?.id) {
      setProviderReservationRows([]);
      setProviderReservationSummary({});
      return [];
    }
    const data = await apiRequest<any>(
      `/api/reservations/provider/${currentUser.id}`,
      { auth: true }
    );
    // El backend responde { reservations, summary }.
    const list = Array.isArray(data) ? data : data?.reservations ?? [];
    const summary = Array.isArray(data) ? {} : data?.summary ?? {};
    setProviderReservationRows(Array.isArray(list) ? list : []);
    setProviderReservationSummary(summary ?? {});
    return Array.isArray(list) ? list : [];
  }, [currentUser?.id]);

  // Carga inicial: eventos + carrito + settings.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      setIsLoading(true);
      try {
        await fetchEvents();
      } catch (err: any) {
        if (__DEV__) console.error('No se pudieron cargar los eventos:', err);
        const cached = await AsyncStorage.getItem(STORAGE_KEYS.EVENTS_CACHE);
        if (cached) {
          try {
            setEvents((JSON.parse(cached) as CalendarEvent[]).map(mapApiEvent));
          } catch {
            setEvents([]);
          }
        }
        if (!cancelled) setError(err?.message || 'No se pudieron cargar los eventos.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();

    (async () => {
      const [cartData, settingsData] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.CART),
        AsyncStorage.getItem(STORAGE_KEYS.SETTINGS),
      ]);
      if (cartData) setCart(JSON.parse(cartData));
      if (settingsData) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(settingsData) });
    })().catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [fetchEvents]);

  // Al iniciar/cerrar sesión, recargar las reservas del usuario.
  useEffect(() => {
    if (!currentUser?.id) {
      setReservationRows([]);
      return;
    }
    fetchReservations().catch((err) => {
      if (__DEV__) console.error('No se pudieron cargar las reservas:', err);
    });
  }, [currentUser?.id, fetchReservations]);

  // Las reservas donde el usuario es el organizador (panel "Administrar Reservas").
  useEffect(() => {
    if (!currentUser?.id) {
      setProviderReservationRows([]);
      setProviderReservationSummary({});
      return;
    }
    fetchProviderReservations().catch((err) => {
      if (__DEV__) console.error('No se pudieron cargar las reservas recibidas:', err);
    });
  }, [currentUser?.id, fetchProviderReservations]);

  // ── CRUD de eventos ───────────────────────────────────────────────────────
  const addEvent = useCallback(
    async (event: Omit<CalendarEvent, 'id' | 'provider' | 'currentParticipants' | 'status'>) => {
      if (!currentUser) throw new Error('Necesitás iniciar sesión para crear eventos.');

      const created = await apiRequest<any>('/api/events', {
        method: 'POST',
        auth: true,
        body: {
          title: event.title,
          description: event.description,
          category: event.category,
          date: event.date,
          startTime: event.startTime,
          endTime: event.endTime,
          location: event.location ?? '',
          isOnline: event.isOnline,
          maxParticipants: event.maxParticipants,
          currentParticipants: 0,
          price: event.price,
          image: event.image ?? null,
          meetingPoint: event.meetingPoint ?? null,
          includeLocationInEmail: event.includeLocationInEmail !== false,
          tags: event.tags,
          status: 'upcoming',
          // Recurrencia (2026-12-04): el backend materializa la serie.
          isRecurring: Boolean(event.isRecurring),
          recurringStartDate: event.recurringStartDate ?? null,
          recurringEndDate: event.recurringEndDate ?? null,
          daysOfWeek: Array.isArray(event.daysOfWeek) ? event.daysOfWeek : [],
        },
      });

      const mapped = await fetchEvents();
      return (
        mapped.find((item) => item.id === String(created?.id)) ??
        mapApiEvent({ ...created, provider: currentUser })
      );
    },
    [currentUser, fetchEvents]
  );

  const updateEvent = useCallback(
    async (eventId: string, updates: Partial<CalendarEvent>) => {
      await apiRequest(`/api/events/${eventId}`, {
        method: 'PUT',
        auth: true,
        body: {
          title: updates.title,
          description: updates.description,
          category: updates.category,
          startTime: updates.startTime,
          endTime: updates.endTime,
          date: updates.date,
          location: updates.location,
          isOnline: updates.isOnline,
          maxParticipants: updates.maxParticipants,
          price: updates.price,
          image: updates.image,
          meetingPoint: updates.meetingPoint,
          // `false` es un valor con sentido (ocultar la ubicación del email),
          // por eso se manda explícito y no con `?? true`.
          includeLocationInEmail: updates.includeLocationInEmail !== false,
          tags: updates.tags,
          status: updates.status,
          // Recurrencia (2026-12-04): si cambian las fechas o los días, el
          // backend re-materializa la serie; si no, actualiza todas las
          // ocurrencias.
          isRecurring: updates.isRecurring,
          recurringStartDate: updates.recurringStartDate ?? null,
          recurringEndDate: updates.recurringEndDate ?? null,
          daysOfWeek: Array.isArray(updates.daysOfWeek) ? updates.daysOfWeek : [],
        },
      });
      await fetchEvents();
    },
    [fetchEvents]
  );

  const deleteEvent = useCallback(
    async (eventId: string) => {
      await apiRequest(`/api/events/${eventId}`, { method: 'DELETE', auth: true });
      await fetchEvents();
    },
    [fetchEvents]
  );

  // ── Carrito (local) ───────────────────────────────────────────────────────
  const addToCart = useCallback(
    async (eventId: string, numberOfSpots: number = 1) => {
      const event = events.find((item) => item.id === eventId);
      if (!event) return;

      const existingItem = cart.find((item) => item.eventId === eventId);

      let updatedCart: CartItem[];
      if (existingItem) {
        updatedCart = cart.map((item) =>
          item.eventId === eventId
            ? {
                ...item,
                numberOfSpots: item.numberOfSpots + numberOfSpots,
                price: item.event.price * (item.numberOfSpots + numberOfSpots),
              }
            : item
        );
      } else {
        const newItem: CartItem = {
          eventId,
          event,
          numberOfSpots,
          price: event.price * numberOfSpots,
        };
        updatedCart = [...cart, newItem];
      }

      await AsyncStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(updatedCart));
      setCart(updatedCart);
    },
    [cart, events]
  );

  const removeFromCart = useCallback(
    async (eventId: string) => {
      const updatedCart = cart.filter((item) => item.eventId !== eventId);
      await AsyncStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(updatedCart));
      setCart(updatedCart);
    },
    [cart]
  );

  const clearCart = useCallback(async () => {
    await AsyncStorage.setItem(STORAGE_KEYS.CART, JSON.stringify([]));
    setCart([]);
  }, []);

  // ── Reservas (backend real) ───────────────────────────────────────────────
  /**
   * Crea una reserva del checkout unificado.
   *
   * Sirve para los cuatro tipos de ítem (evento, servicio, producto y
   * alojamiento). El precio y el proveedor los deriva el backend de la base:
   * el cliente nunca los manda.
   */
  const createUnifiedReservation = useCallback(
    async (payload: {
      type: 'event' | 'service' | 'product' | 'lodging';
      id: string;
      quantity?: number;
      date?: string;
      endDate?: string;
      time?: string;
      guests?: number;
      notes?: string;
    }) => {
      if (!currentUser) throw new Error('Necesitás iniciar sesión para reservar.');

      const quantity = Math.max(1, payload.quantity ?? 1);
      const body: Record<string, any> = { paymentMethod: 'mercadopago' };

      if (payload.type === 'event') {
        body.eventId = Number(payload.id);
        body.numberOfSpots = quantity;
      } else if (payload.type === 'service') {
        body.serviceId = String(payload.id);
        body.numberOfSpots = quantity;
        body.scheduledDate = payload.date;
        if (payload.time) body.scheduledTime = payload.time;
      } else if (payload.type === 'product') {
        body.productId = Number(payload.id);
        body.quantity = quantity;
      } else {
        body.lodgingId = Number(payload.id);
        body.checkIn = payload.date;
        body.checkOut = payload.endDate;
        body.guests = payload.guests ?? 1;
        if (payload.notes) body.notes = payload.notes;
      }

      const created = await apiRequest<any>('/api/reservations', {
        method: 'POST',
        auth: true,
        body,
      });

      await Promise.all([
        fetchReservations().catch(() => undefined),
        fetchProviderReservations().catch(() => undefined),
        fetchEvents().catch(() => undefined),
      ]);

      return created;
    },
    [currentUser, fetchEvents, fetchProviderReservations, fetchReservations]
  );

  const cancelReservation = useCallback(
    async (reservationId: string) => {
      await apiRequest(`/api/reservations/${reservationId}/status`, {
        method: 'PUT',
        auth: true,
        body: { status: 'cancelled' },
      });
      await Promise.all([
        fetchReservations().catch(() => undefined),
        fetchEvents().catch(() => undefined),
      ]);
    },
    [fetchEvents, fetchReservations]
  );

  // ── Gestión de reservas como organizador ─────────────────────────────────
  /**
   * Cambia el estado de una reserva (aprobar / rechazar / cancelar).
   * El backend valida la transición y que seas el dueño del evento.
   */
  const setReservationStatus = useCallback(
    async (reservationId: string, status: string) => {
      const result = await apiRequest<any>(`/api/reservations/${reservationId}/status`, {
        method: 'PUT',
        auth: true,
        body: { status },
      });
      await Promise.all([
        fetchProviderReservations().catch(() => undefined),
        fetchReservations().catch(() => undefined),
        fetchEvents().catch(() => undefined),
      ]);
      return result;
    },
    [fetchEvents, fetchProviderReservations, fetchReservations]
  );

  /** Aprueba una reserva. Si el evento tiene precio, se genera el checkout. */
  const approveReservation = useCallback(
    async (reservationId: string) => setReservationStatus(reservationId, 'approved'),
    [setReservationStatus]
  );

  /** Rechaza una reserva: se le avisa al cliente por email. */
  const rejectReservation = useCallback(
    async (reservationId: string) => setReservationStatus(reservationId, 'rejected'),
    [setReservationStatus]
  );

  /** Confirma manualmente una reserva ya pagada (respaldo del webhook). */
  const confirmReservation = useCallback(
    async (reservationId: string) => {
      const result = await apiRequest<any>(`/api/reservations/${reservationId}/confirm`, {
        method: 'POST',
        auth: true,
        body: {},
      });
      await Promise.all([
        fetchProviderReservations().catch(() => undefined),
        fetchReservations().catch(() => undefined),
        fetchEvents().catch(() => undefined),
      ]);
      return result;
    },
    [fetchEvents, fetchProviderReservations, fetchReservations]
  );

  /**
   * Genera (o devuelve) el link de pago de MercadoPago de una reserva.
   * Devuelve el `init_point` para abrir el checkout.
   */
  const checkoutReservation = useCallback(
    async (reservationId: string) => {
      const result = await apiRequest<any>(
        `/api/reservations/${reservationId}/checkout/mercadopago`,
        { method: 'POST', auth: true, body: {} }
      );
      await Promise.all([
        fetchProviderReservations().catch(() => undefined),
        fetchReservations().catch(() => undefined),
      ]);
      return result;
    },
    [fetchProviderReservations, fetchReservations]
  );

  const updateSettings = useCallback(
    async (newSettings: Partial<UserCalendarSettings>) => {
      const updatedSettings = { ...settings, ...newSettings };
      await AsyncStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updatedSettings));
      setSettings(updatedSettings);
    },
    [settings]
  );

  // ── Derivados ─────────────────────────────────────────────────────────────
  const reservations = useMemo(
    () => reservationRows.map((row) => mapReservation(row, events, currentUser)),
    [reservationRows, events, currentUser]
  );

  /** Reservas donde el usuario es el organizador. */
  const providerReservations = useMemo(
    () => providerReservationRows.map((row) => mapProviderReservation(row, events)),
    [providerReservationRows, events]
  );

  const userEvents = useMemo(() => {
    if (!currentUser) return [];
    return events.filter((event) => event.providerId === currentUser.id);
  }, [events, currentUser]);

  const userReservations = useMemo(() => {
    if (!currentUser) return [];
    return reservations.filter((reservation) => reservation.userId === currentUser.id);
  }, [reservations, currentUser]);

  const upcomingEvents = useMemo(() => {
    const now = new Date();
    return events
      .filter((event) => {
        const eventDate = new Date(`${event.date}T${event.startTime}:00`);
        if (Number.isNaN(eventDate.getTime())) return false;
        return eventDate > now && event.status === 'upcoming';
      })
      .sort((a, b) => {
        const dateA = new Date(`${a.date}T${a.startTime}:00`).getTime();
        const dateB = new Date(`${b.date}T${b.startTime}:00`).getTime();
        return dateA - dateB;
      });
  }, [events]);

  const cartTotal = useMemo(
    () => cart.reduce((total, item) => total + item.price, 0),
    [cart]
  );

  return useMemo(
    () => ({
      events,
      reservations,
      providerReservations,
      providerReservationSummary,
      cart,
      settings,
      isLoading,
      error,
      userEvents,
      userReservations,
      upcomingEvents,
      cartTotal,
      addEvent,
      updateEvent,
      deleteEvent,
      addToCart,
      removeFromCart,
      clearCart,
      createUnifiedReservation,
      cancelReservation,
      approveReservation,
      rejectReservation,
      confirmReservation,
      checkoutReservation,
      updateSettings,
      refreshEvents: fetchEvents,
      refreshReservations: fetchReservations,
      refreshProviderReservations: fetchProviderReservations,
    }),
    [
      events,
      reservations,
      providerReservations,
      providerReservationSummary,
      cart,
      settings,
      isLoading,
      error,
      userEvents,
      userReservations,
      upcomingEvents,
      cartTotal,
      addEvent,
      updateEvent,
      deleteEvent,
      addToCart,
      removeFromCart,
      clearCart,
      createUnifiedReservation,
      cancelReservation,
      approveReservation,
      rejectReservation,
      confirmReservation,
      checkoutReservation,
      updateSettings,
      fetchEvents,
      fetchReservations,
      fetchProviderReservations,
    ]
  );
});

// Helper hook to get events for a specific date
export function useEventsForDate(date: string) {
  const { events } = useCalendar();
  return useMemo(() => events.filter((event) => event.date === date), [events, date]);
}

// Helper hook to get available spots for an event
export function useEventAvailability(eventId: string) {
  const { events } = useCalendar();
  const event = events.find((item) => item.id === eventId);

  if (!event) return { available: 0, total: 0, isFull: true };

  const available = event.maxParticipants - event.currentParticipants;
  return {
    available,
    total: event.maxParticipants,
    isFull: available <= 0,
  };
}
