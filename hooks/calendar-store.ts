import createContextHook from '@nkzw/create-context-hook';
import { useState, useEffect, useMemo, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CalendarEvent,
  Reservation,
  ReservationStatus,
  PaymentStatus,
  CartItem,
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
    status: raw?.status ?? 'upcoming',
  };
}

function mapReservation(row: any, events: CalendarEvent[], currentUser: User | null): Reservation {
  const eventId = String(row?.event_id ?? row?.eventId ?? '');
  const event =
    events.find((item) => item.id === eventId) ??
    mapApiEvent({
      id: eventId,
      providerId: row?.provider_id,
      provider_name: row?.provider_name,
      title: row?.event_title ?? 'Evento',
      price: row?.total_price,
    });

  return {
    id: String(row?.id ?? ''),
    eventId,
    event,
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

export const [CalendarProvider, useCalendar] = createContextHook(() => {
  const { currentUser } = useUser();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [reservationRows, setReservationRows] = useState<any[]>([]);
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
          tags: event.tags,
          status: 'upcoming',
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
          tags: updates.tags,
          status: updates.status,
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
  const createReservation = useCallback(
    async (eventId: string, numberOfSpots: number, paymentMethod: string) => {
      if (!currentUser) throw new Error('Necesitás iniciar sesión para reservar.');

      const event = events.find((item) => item.id === eventId);
      if (!event) throw new Error('El evento ya no está disponible.');

      const created = await apiRequest<any>('/api/reservations', {
        method: 'POST',
        auth: true,
        body: {
          eventId: Number(eventId),
          providerId: Number(event.providerId),
          numberOfSpots,
          paymentMethod,
        },
      });

      await Promise.all([
        fetchEvents().catch(() => undefined),
        fetchReservations().catch(() => undefined),
      ]);

      return created;
    },
    [currentUser, events, fetchEvents, fetchReservations]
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

  const updateSettings = useCallback(
    async (newSettings: Partial<UserCalendarSettings>) => {
      const updatedSettings = { ...settings, ...newSettings };
      await AsyncStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updatedSettings));
      setSettings(updatedSettings);
    },
    [settings]
  );

  const checkoutCart = useCallback(
    async (paymentMethod: string) => {
      const created = [];
      // Secuencial: evita carreras al actualizar cupos del mismo evento.
      for (const item of cart) {
        created.push(await createReservation(item.eventId, item.numberOfSpots, paymentMethod));
      }
      await clearCart();
      return created;
    },
    [cart, createReservation, clearCart]
  );

  // ── Derivados ─────────────────────────────────────────────────────────────
  const reservations = useMemo(
    () => reservationRows.map((row) => mapReservation(row, events, currentUser)),
    [reservationRows, events, currentUser]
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
      createReservation,
      cancelReservation,
      updateSettings,
      checkoutCart,
      refreshEvents: fetchEvents,
      refreshReservations: fetchReservations,
    }),
    [
      events,
      reservations,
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
      createReservation,
      cancelReservation,
      updateSettings,
      checkoutCart,
      fetchEvents,
      fetchReservations,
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
