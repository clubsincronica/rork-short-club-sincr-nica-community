import React, { useState, useMemo } from 'react';
import { canManageEvents, isEventOwner, hasAdminRole } from '@/constants/club';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Switch,
  Alert,
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Users,
  DollarSign,
  Plus,
  Edit2,
  Trash2,
  ShoppingCart,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  CheckCircle,
  Settings,
  Globe,
  Lock,
  CreditCard,
  Tag,
} from 'lucide-react-native';
import { useCalendar, useEventsForDate } from '@/hooks/calendar-store';
import { useUser } from '@/hooks/user-store';
import { Colors, Gradients } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';
import { formatDateAR, MONTHS_ES } from '@/utils/date';
import { DateField } from '@/components/DateField';
import { LinearGradient } from 'expo-linear-gradient';
import { CalendarEvent, ServiceCategory } from '@/types/user';
import { router } from 'expo-router';

const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const SERVICE_CATEGORIES: { value: ServiceCategory; label: string }[] = [
  { value: 'yoga', label: 'Yoga' },
  { value: 'meditation', label: 'Meditación' },
  { value: 'healing', label: 'Sanación' },
  { value: 'coaching', label: 'Coaching' },
  { value: 'therapy', label: 'Terapia' },
  { value: 'nutrition', label: 'Nutrición' },
  { value: 'energy-work', label: 'Trabajo Energético' },
  { value: 'spiritual-guidance', label: 'Guía Espiritual' },
];

export default function CalendarScreen() {
  const insets = useSafeAreaInsets();
  const { currentUser } = useUser();
  const {
    events,
    userReservations,
    cart,
    cartTotal,
    settings,
    isLoading,
    addEvent,
    updateEvent,
    deleteEvent,
    addToCart,
    removeFromCart,
    clearCart,
    cancelReservation,
    updateSettings,
    checkoutReservation,
  } = useCalendar();

  const [selectedDate, setSelectedDate] = useState(new Date());
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [viewMode, setViewMode] = useState<'calendar' | 'myEvents' | 'reservations' | 'settings'>('calendar');
  const [isEventModalVisible, setIsEventModalVisible] = useState(false);
  const [isCartModalVisible, setIsCartModalVisible] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [eventForm, setEventForm] = useState({
    title: '',
    description: '',
    category: 'yoga' as ServiceCategory,
    date: '',
    startTime: '',
    endTime: '',
    location: '',
    isOnline: false,
    maxParticipants: 10,
    price: 0,
    tags: '',
  });

  const selectedDateString = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`;
  const eventsForSelectedDate = useEventsForDate(selectedDateString);

  // "Mis eventos": los que creó la persona (el título de la pestaña es
  // "Mis Eventos Creados"). Antes usaba `canManageEvent`, que además de los
  // propios metía los eventos de las cuentas "del club" según una lista de
  // EMAILS que no coincide con los roles de la DB.
  const manageableEvents = useMemo(
    () => events.filter((event) => isEventOwner(event, currentUser)),
    [events, currentUser]
  );

  // Generate calendar days
  const calendarDays = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - firstDay.getDay());

    const days = [];
    const current = new Date(startDate);

    while (current <= lastDay || current.getDay() !== 0) {
      days.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }

    return days;
  }, [currentMonth]);

  const handlePreviousMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1));
  };

  const handleCreateEvent = async () => {
    if (!currentUser || !canManageEvents(currentUser)) {
      Alert.alert('Permiso Requerido', 'Solo las cuentas del club y los proveedores de servicios pueden crear eventos.');
      return;
    }

    if (!eventForm.title || !eventForm.date || !eventForm.startTime || !eventForm.endTime) {
      Alert.alert('Error', 'Por favor completa todos los campos requeridos.');
      return;
    }

    const newEvent = await addEvent({
      providerId: currentUser.id,
      title: eventForm.title,
      description: eventForm.description,
      category: eventForm.category,
      date: eventForm.date,
      startTime: eventForm.startTime,
      endTime: eventForm.endTime,
      location: eventForm.location,
      isOnline: eventForm.isOnline,
      maxParticipants: eventForm.maxParticipants,
      price: eventForm.price,
      tags: eventForm.tags.split(',').map(t => t.trim()).filter(t => t),
    }).catch((error: any) => {
      Alert.alert('Error', error?.message || 'No se pudo crear el evento.');
      return null;
    });

    if (newEvent) {
      setIsEventModalVisible(false);
      resetEventForm();
      Alert.alert('Éxito', 'Evento creado exitosamente.');
    }
  };

  const handleUpdateEvent = async () => {
    if (!editingEvent) return;

    await updateEvent(editingEvent.id, {
      title: eventForm.title,
      description: eventForm.description,
      category: eventForm.category,
      date: eventForm.date,
      startTime: eventForm.startTime,
      endTime: eventForm.endTime,
      location: eventForm.location,
      isOnline: eventForm.isOnline,
      maxParticipants: eventForm.maxParticipants,
      price: eventForm.price,
      tags: eventForm.tags.split(',').map(t => t.trim()).filter(t => t),
    }).catch((error: any) => {
      Alert.alert('Error', error?.message || 'No se pudo actualizar el evento.');
      return null;
    });

    setIsEventModalVisible(false);
    setEditingEvent(null);
    resetEventForm();
    Alert.alert('Éxito', 'Evento actualizado exitosamente.');
  };

  const handleDeleteEvent = (eventId: string) => {
    Alert.alert(
      'Confirmar Eliminación',
      '¿Estás seguro de que quieres eliminar este evento?',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteEvent(eventId);
              Alert.alert('Éxito', 'Evento eliminado.');
            } catch (error: any) {
              Alert.alert('Error', error?.message || 'No se pudo eliminar el evento.');
            }
          },
        },
      ]
    );
  };

  const handleReserveEvent = async (event: CalendarEvent) => {
    if (!currentUser) {
      Alert.alert('Iniciar Sesión', 'Por favor inicia sesión para hacer una reserva.');
      return;
    }

    await addToCart(event.id);
    Alert.alert('Añadido al Carrito', `${event.title} ha sido añadido a tu carrito.`);
  };

  const handleCheckout = async () => {
    if (cart.length === 0) return;

    // El checkout real crea las reservas contra el backend y de ahí sale el
    // pago con MercadoPago: no hay un "pago" simulado acá.
    setIsCartModalVisible(false);
    router.push({ pathname: '/checkout', params: { cart: 'events' } });
  };

  /**
   * Una reserva aprobada está esperando el pago: se pide el link de
   * MercadoPago y se abre el checkout del proveedor.
   */
  const handlePayReservation = async (reservationId: string) => {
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
    }
  };

  const RESERVATION_STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente',
    approved: 'Aprobada',
    confirmed: 'Confirmada',
    rejected: 'Rechazada',
    cancelled: 'Cancelada',
  };

  const resetEventForm = () => {
    setEventForm({
      title: '',
      description: '',
      category: 'yoga',
      date: selectedDateString,
      startTime: '',
      endTime: '',
      location: '',
      isOnline: false,
      maxParticipants: 10,
      price: 0,
      tags: '',
    });
  };

  const openEventModal = (event?: CalendarEvent) => {
    if (event) {
      setEditingEvent(event);
      setEventForm({
        title: event.title,
        description: event.description,
        category: event.category,
        date: event.date,
        startTime: event.startTime,
        endTime: event.endTime,
        location: event.location || '',
        isOnline: event.isOnline,
        maxParticipants: event.maxParticipants,
        price: event.price,
        tags: event.tags.join(', '),
      });
    } else {
      setEditingEvent(null);
      resetEventForm();
    }
    setIsEventModalVisible(true);
  };

  const renderCalendarDay = (date: Date) => {
    const dateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const dayEvents = events.filter(e => e.date === dateString);
    const isToday = date.toDateString() === new Date().toDateString();
    const isSelected = date.toDateString() === selectedDate.toDateString();
    const isCurrentMonth = date.getMonth() === currentMonth.getMonth();

    return (
      <TouchableOpacity
        key={dateString}
        style={[
          styles.calendarDay,
          isToday && styles.calendarDayToday,
          isSelected && styles.calendarDaySelected,
          !isCurrentMonth && styles.calendarDayOtherMonth,
        ]}
        onPress={() => setSelectedDate(date)}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        // Nombre accesible del día (igual que el selector de fecha): sin esto
        // el lector de pantalla decía sólo el número y no se podía saber qué
        // día se está eligiendo.
        accessibilityLabel={`${date.getDate()} de ${MONTHS_ES[date.getMonth()]} de ${date.getFullYear()}`}
      >
        <Text
          style={[
            styles.calendarDayText,
            isToday && styles.calendarDayTextToday,
            isSelected && styles.calendarDayTextSelected,
            !isCurrentMonth && styles.calendarDayTextOtherMonth,
          ]}
        >
          {date.getDate()}
        </Text>
        {dayEvents.length > 0 && (
          <View style={styles.calendarDayDot} />
        )}
      </TouchableOpacity>
    );
  };

  const renderEvent = ({ item }: { item: CalendarEvent }) => {
    // El evento puede ser del usuario o de una cuenta administradora del club.
    //
    // El LÁPIZ (editar) y la PAPELERA (borrar) usan la MISMA regla que el
    // backend: dueño **o** cuenta con rol `admin`/`superuser` en la DB
    // (`resolveCurrentRole`). Antes el front decidía por una lista de EMAILS
    // de cuentas del club, que no coincide con los roles de la DB: la cuenta
    // real de Eul arra (`eularra@gmail.com`, role `user`) veía el lápiz sobre
    // eventos ajenos y al guardar daba "403 You do not own this event"
    // (2026-12-04, reportado por Mati). Ahora el lápiz NUNCA lleva a un 403.
    const isMyEvent = isEventOwner(item, currentUser);
    const canManageThisEvent = isMyEvent || hasAdminRole(currentUser);
    const hasReservation = userReservations.some(r => r.eventId === item.id && r.status !== 'cancelled');
    const availableSpots = item.maxParticipants - item.currentParticipants;
    // Quién organiza el evento: se muestra en la agenda del club para que
    // quede claro de quién es cada encuentro.
    const organizerName = (item.provider?.name || '').trim();

    return (
      <View style={styles.eventCard}>
        {item.image ? (
          // La foto del evento: antes no se renderizaba en la agenda y sólo se
          // veía (a veces) en el detalle. `item.image` llega como URL pública
          // (`/api/events/:id/image`) desde el backend.
          <Image
            source={{ uri: item.image }}
            style={styles.eventCover}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : null}
        <View style={styles.eventHeader}>
          <View style={styles.eventTime}>
            <Clock size={14} color={Colors.text} />
            <Text style={styles.eventTimeText}>
              {item.startTime} - {item.endTime}
            </Text>
          </View>
          {canManageThisEvent && (
            <View style={styles.eventActions}>
              {/* Etiquetas de accesibilidad: el lector de pantalla tiene que
                  poder decir qué hace cada botón ("Editar Travesía Sonora")
                  y no "botón". Además permite verificar en los tests que el
                  lápiz NO aparece sobre eventos ajenos. */}
              <TouchableOpacity
                onPress={() => openEventModal(item)}
                accessibilityRole="button"
                accessibilityLabel={`Editar ${item.title}`}
              >
                <Edit2 size={18} color={Colors.text} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleDeleteEvent(item.id)}
                accessibilityRole="button"
                accessibilityLabel={`Eliminar ${item.title}`}
              >
                <Trash2 size={18} color={Colors.danger} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View style={styles.eventTitleRow}>
          <Text style={styles.eventTitle}>{item.title}</Text>
          {isMyEvent ? (
            <View style={styles.ownEventBadge}>
              <CheckCircle size={12} color={Colors.text} />
              <Text style={styles.ownEventBadgeText}>Tu evento</Text>
            </View>
          ) : organizerName ? (
            <View style={styles.organizerBadge}>
              <Users size={12} color={Colors.textLight} />
              <Text style={styles.organizerBadgeText} numberOfLines={1}>
                {organizerName}
              </Text>
            </View>
          ) : null}
        </View>
        {item.description && (
          <Text style={styles.eventDescription} numberOfLines={2}>
            {item.description}
          </Text>
        )}

        <View style={styles.eventDetails}>
          {item.location && (
            <View style={styles.eventDetail}>
              <MapPin size={12} color={Colors.textLight} />
              <Text style={styles.eventDetailText}>{item.location}</Text>
            </View>
          )}
          <View style={styles.eventDetail}>
            <Users size={12} color={Colors.textLight} />
            <Text style={styles.eventDetailText}>
              {item.currentParticipants}/{item.maxParticipants} participantes
            </Text>
          </View>
          {item.price > 0 && (
            <View style={styles.eventDetail}>
              <DollarSign size={12} color={Colors.textLight} />
              <Text style={styles.eventDetailText}>{formatPrice(item.price)}</Text>
            </View>
          )}
        </View>

        {item.tags.length > 0 && (
          <View style={styles.eventTags}>
            {item.tags.slice(0, 3).map((tag, index) => (
              <View key={index} style={styles.eventTag}>
                <Text style={styles.eventTagText}>{tag}</Text>
              </View>
            ))}
          </View>
        )}

        {!isMyEvent && (
          <View style={styles.eventFooter}>
            {hasReservation ? (
              <View style={styles.reservedBadge}>
                <Check size={14} color={Colors.success} />
                <Text style={styles.reservedText}>Reservado</Text>
              </View>
            ) : availableSpots > 0 ? (
              <TouchableOpacity
                style={styles.reserveButton}
                onPress={() => handleReserveEvent(item)}
              >
                <ShoppingCart size={16} color={Colors.textOnGold} />
                <Text style={styles.reserveButtonText}>Reservar</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.fullBadge}>
                <Text style={styles.fullText}>Completo</Text>
              </View>
            )}
          </View>
        )}
      </View>
    );
  };

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={Colors.text} />
        <Text style={styles.loadingText}>Conectando con el servidor…</Text>
        <Text style={styles.loadingHint}>
          Si tarda, es que el servidor se está despertando. Recargá en un momento.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <Text style={styles.headerTitle}>Mi Calendario</Text>
        <View style={styles.headerTabs}>
          <TouchableOpacity
            style={[styles.headerTab, viewMode === 'calendar' && styles.headerTabActive]}
            onPress={() => setViewMode('calendar')}
          >
            <CalendarIcon size={18} color={viewMode === 'calendar' ? Colors.white : 'rgba(255,255,255,0.7)'} />
            <Text style={[styles.headerTabText, viewMode === 'calendar' && styles.headerTabTextActive]}>
              Calendario
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerTab, viewMode === 'myEvents' && styles.headerTabActive]}
            onPress={() => setViewMode('myEvents')}
          >
            <Clock size={18} color={viewMode === 'myEvents' ? Colors.white : 'rgba(255,255,255,0.7)'} />
            <Text style={[styles.headerTabText, viewMode === 'myEvents' && styles.headerTabTextActive]}>
              Mis Eventos
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerTab, viewMode === 'reservations' && styles.headerTabActive]}
            onPress={() => setViewMode('reservations')}
          >
            <Check size={18} color={viewMode === 'reservations' ? Colors.white : 'rgba(255,255,255,0.7)'} />
            <Text style={[styles.headerTabText, viewMode === 'reservations' && styles.headerTabTextActive]}>
              Reservas
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerTab, viewMode === 'settings' && styles.headerTabActive]}
            onPress={() => setViewMode('settings')}
          >
            <Settings size={18} color={viewMode === 'settings' ? Colors.white : 'rgba(255,255,255,0.7)'} />
            <Text style={[styles.headerTabText, viewMode === 'settings' && styles.headerTabTextActive]}>
              Ajustes
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {viewMode === 'calendar' && (
        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.calendarContainer}>
            <View style={styles.calendarHeader}>
              <TouchableOpacity onPress={handlePreviousMonth}>
                <ChevronLeft size={24} color={Colors.text} />
              </TouchableOpacity>
              <Text style={styles.calendarMonth}>
                {MONTHS[currentMonth.getMonth()]} {currentMonth.getFullYear()}
              </Text>
              <TouchableOpacity onPress={handleNextMonth}>
                <ChevronRight size={24} color={Colors.text} />
              </TouchableOpacity>
            </View>

            <View style={styles.calendarWeekdays}>
              {WEEKDAYS.map(day => (
                <Text key={day} style={styles.calendarWeekday}>
                  {day}
                </Text>
              ))}
            </View>

            <View style={styles.calendarGrid}>
              {calendarDays.map(day => renderCalendarDay(day))}
            </View>
          </View>

          <View style={styles.selectedDateSection}>
            <View style={styles.selectedDateHeader}>
              <View style={styles.selectedDateHeaderText}>
                <Text style={styles.selectedDateTitle}>
                  {selectedDate.getDate()} de {MONTHS[selectedDate.getMonth()]}
                </Text>
                <Text style={styles.agendaHint}>
                  Agenda del club · lo que pasa en el club ese día
                </Text>
              </View>
              {canManageEvents(currentUser) && (
                <TouchableOpacity
                  style={styles.addEventButton}
                  onPress={() => router.push('/create-action?type=event')}
                >
                  <Plus size={20} color={Colors.textOnGold} />
                </TouchableOpacity>
              )}
            </View>

            {eventsForSelectedDate.length > 0 ? (
              <View>
                {eventsForSelectedDate.map(event => (
                  <View key={event.id}>
                    {renderEvent({ item: event })}
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.noEventsContainer}>
                <CalendarIcon size={48} color={Colors.border} />
                <Text style={styles.noEventsText}>No hay eventos para este día</Text>
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {viewMode === 'myEvents' && (
        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>Mis Eventos Creados</Text>
            {manageableEvents.length > 0 ? (
              <View>
                {manageableEvents.map(event => (
                  <View key={event.id}>
                    {renderEvent({ item: event })}
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.emptyState}>
                <CalendarIcon size={48} color={Colors.border} />
                <Text style={styles.emptyStateText}>No has creado ningún evento</Text>
                {canManageEvents(currentUser) && (
                  <TouchableOpacity
                    style={styles.createFirstEventButton}
                    onPress={() => openEventModal()}
                  >
                    <Text style={styles.createFirstEventText}>Crear mi primer evento</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {viewMode === 'reservations' && (
        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>Mis Reservas</Text>
            {userReservations.filter(r => r.status !== 'cancelled').length > 0 ? (
              userReservations
                .filter(r => r.status !== 'cancelled')
                .map(reservation => (
                  <View key={reservation.id} style={styles.reservationCard}>
                    <View style={styles.reservationHeader}>
                      <Text style={styles.reservationTitle}>
                        {reservation.itemTitle || reservation.event.title}
                      </Text>
                      <View style={[
                        styles.reservationStatus,
                        reservation.status === 'confirmed' && styles.reservationStatusConfirmed,
                        reservation.status === 'pending' && styles.reservationStatusPending,
                      ]}>
                        <Text style={styles.reservationStatusText}>
                          {RESERVATION_STATUS_LABEL[reservation.status] ?? 'Pendiente'}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.reservationDetails}>
                      {reservation.itemDate ? (
                        <Text style={styles.reservationDetail}>
                          <CalendarIcon size={12} color={Colors.textLight} /> {formatDateAR(reservation.itemDate)}
                        </Text>
                      ) : null}
                      {reservation.itemTime ? (
                        <Text style={styles.reservationDetail}>
                          <Clock size={12} color={Colors.textLight} /> {reservation.itemTime}
                        </Text>
                      ) : null}
                      <Text style={styles.reservationDetail}>
                        <Users size={12} color={Colors.textLight} /> {reservation.numberOfSpots} plaza(s)
                      </Text>
                      <Text style={styles.reservationDetail}>
                        <DollarSign size={12} color={Colors.textLight} /> {formatPrice(reservation.totalPrice)}
                      </Text>
                    </View>
                    {reservation.status === 'approved' ? (
                      <TouchableOpacity
                        style={styles.payReservationButton}
                        onPress={() => handlePayReservation(reservation.id)}
                      >
                        <CreditCard size={16} color={Colors.textOnGold} />
                        <Text style={styles.payReservationText}>Completar pago</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      style={styles.cancelReservationButton}
                      onPress={() => {
                        Alert.alert(
                          'Cancelar Reserva',
                          '¿Estás seguro de que quieres cancelar esta reserva?',
                          [
                            { text: 'No', style: 'cancel' },
                            {
                              text: 'Sí, cancelar',
                              style: 'destructive',
                              onPress: () => cancelReservation(reservation.id),
                            },
                          ]
                        );
                      }}
                    >
                      <X size={16} color={Colors.danger} />
                      <Text style={styles.cancelReservationText}>Cancelar</Text>
                    </TouchableOpacity>
                  </View>
                ))
            ) : (
              <View style={styles.emptyState}>
                <Check size={48} color={Colors.border} />
                <Text style={styles.emptyStateText}>No tienes reservas activas</Text>
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {viewMode === 'settings' && (
        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionTitle}>Configuración del Calendario</Text>
            
            <View style={styles.settingItem}>
              <View style={styles.settingLeft}>
                <Globe size={20} color={Colors.text} />
                <View style={styles.settingInfo}>
                  <Text style={styles.settingTitle}>Calendario Público</Text>
                  <Text style={styles.settingDescription}>
                    Permite que otros usuarios vean tu calendario
                  </Text>
                </View>
              </View>
              <Switch
                value={settings.isPublic}
                onValueChange={(value) => updateSettings({ isPublic: value })}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={Colors.white}
              />
            </View>

            <View style={styles.settingItem}>
              <View style={styles.settingLeft}>
                <Users size={20} color={Colors.text} />
                <View style={styles.settingInfo}>
                  <Text style={styles.settingTitle}>Permitir Reservas</Text>
                  <Text style={styles.settingDescription}>
                    Los usuarios pueden reservar tus eventos
                  </Text>
                </View>
              </View>
              <Switch
                value={settings.allowReservations}
                onValueChange={(value) => updateSettings({ allowReservations: value })}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={Colors.white}
              />
            </View>

            <View style={styles.settingItem}>
              <View style={styles.settingLeft}>
                <Check size={20} color={Colors.text} />
                <View style={styles.settingInfo}>
                  <Text style={styles.settingTitle}>Auto-confirmar Reservas</Text>
                  <Text style={styles.settingDescription}>
                    Las reservas se confirman automáticamente
                  </Text>
                </View>
              </View>
              <Switch
                value={settings.autoConfirmReservations}
                onValueChange={(value) => updateSettings({ autoConfirmReservations: value })}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={Colors.white}
              />
            </View>
          </View>
        </ScrollView>
      )}

      {cart.length > 0 && (
        <TouchableOpacity
          style={styles.cartButton}
          onPress={() => setIsCartModalVisible(true)}
        >
          <ShoppingCart size={24} color={Colors.textOnGold} />
          <View style={styles.cartBadge}>
            <Text style={styles.cartBadgeText}>{cart.length}</Text>
          </View>
        </TouchableOpacity>
      )}

      {/* Event Creation/Edit Modal */}
      <Modal
        visible={isEventModalVisible}
        animationType="slide"
        transparent={true}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingEvent ? 'Editar Evento' : 'Crear Evento'}
              </Text>
              <TouchableOpacity onPress={() => setIsEventModalVisible(false)}>
                <X size={24} color={Colors.textLight} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Título *</Text>
                <TextInput
                  style={styles.input}
                  value={eventForm.title}
                  onChangeText={(text) => setEventForm({ ...eventForm, title: text })}
                  placeholder="Nombre del evento"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Descripción</Text>
                <TextInput
                  style={[styles.input, styles.textArea]}
                  value={eventForm.description}
                  onChangeText={(text) => setEventForm({ ...eventForm, description: text })}
                  placeholder="Describe tu evento..."
                  multiline
                  numberOfLines={4}
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Categoría</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {SERVICE_CATEGORIES.map(cat => (
                    <TouchableOpacity
                      key={cat.value}
                      style={[
                        styles.categoryChip,
                        eventForm.category === cat.value && styles.categoryChipActive,
                      ]}
                      onPress={() => setEventForm({ ...eventForm, category: cat.value })}
                    >
                      <Text
                        style={[
                          styles.categoryChipText,
                          eventForm.category === cat.value && styles.categoryChipTextActive,
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              <View style={styles.inputRow}>
                <View style={[styles.inputGroup, styles.inputGroupHalf]}>
                  <DateField
                    label="Fecha *"
                    value={eventForm.date}
                    onChange={(text) => setEventForm({ ...eventForm, date: text })}
                  />
                </View>
                <View style={[styles.inputGroup, styles.inputGroupHalf]}>
                  <Text style={styles.inputLabel}>Precio (ARS)</Text>
                  <TextInput
                    style={styles.input}
                    value={eventForm.price.toString()}
                    onChangeText={(text) => setEventForm({ ...eventForm, price: parseFloat(text) || 0 })}
                    placeholder="0"
                    keyboardType="numeric"
                  />
                </View>
              </View>

              <View style={styles.inputRow}>
                <View style={[styles.inputGroup, styles.inputGroupHalf]}>
                  <Text style={styles.inputLabel}>Hora Inicio *</Text>
                  <TextInput
                    style={styles.input}
                    value={eventForm.startTime}
                    onChangeText={(text) => setEventForm({ ...eventForm, startTime: text })}
                    placeholder="HH:MM"
                  />
                </View>
                <View style={[styles.inputGroup, styles.inputGroupHalf]}>
                  <Text style={styles.inputLabel}>Hora Fin *</Text>
                  <TextInput
                    style={styles.input}
                    value={eventForm.endTime}
                    onChangeText={(text) => setEventForm({ ...eventForm, endTime: text })}
                    placeholder="HH:MM"
                  />
                </View>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Ubicación</Text>
                <TextInput
                  style={styles.input}
                  value={eventForm.location}
                  onChangeText={(text) => setEventForm({ ...eventForm, location: text })}
                  placeholder="Dirección o enlace online"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Máx. Participantes</Text>
                <TextInput
                  style={styles.input}
                  value={eventForm.maxParticipants.toString()}
                  onChangeText={(text) => setEventForm({ ...eventForm, maxParticipants: parseInt(text) || 1 })}
                  placeholder="10"
                  keyboardType="numeric"
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Etiquetas (separadas por comas)</Text>
                <TextInput
                  style={styles.input}
                  value={eventForm.tags}
                  onChangeText={(text) => setEventForm({ ...eventForm, tags: text })}
                  placeholder="relajación, principiantes, etc."
                />
              </View>

              <View style={styles.switchGroup}>
                <View style={styles.switchLeft}>
                  <Globe size={20} color={Colors.text} />
                  <Text style={styles.switchLabel}>Evento Online</Text>
                </View>
                <Switch
                  value={eventForm.isOnline}
                  onValueChange={(value) => setEventForm({ ...eventForm, isOnline: value })}
                  trackColor={{ false: Colors.border, true: Colors.primary }}
                  thumbColor={Colors.white}
                />
              </View>
            </ScrollView>

            <TouchableOpacity
              style={styles.saveButton}
              onPress={editingEvent ? handleUpdateEvent : handleCreateEvent}
            >
              <Text style={styles.saveButtonText}>
                {editingEvent ? 'Actualizar Evento' : 'Crear Evento'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Cart Modal */}
      <Modal
        visible={isCartModalVisible}
        animationType="slide"
        transparent={true}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Carrito de Reservas</Text>
              <TouchableOpacity onPress={() => setIsCartModalVisible(false)}>
                <X size={24} color={Colors.textLight} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody}>
              {cart.map(item => (
                <View key={item.eventId} style={styles.cartItem}>
                  <View style={styles.cartItemInfo}>
                    <Text style={styles.cartItemTitle}>{item.event.title}</Text>
                    <Text style={styles.cartItemDetails}>
                      {formatDateAR(item.event.date)} • {item.event.startTime}
                    </Text>
                    <Text style={styles.cartItemPrice}>
                      {item.numberOfSpots} plaza(s) × {formatPrice(item.event.price)} = {formatPrice(item.price)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => removeFromCart(item.eventId)}
                    style={styles.cartItemRemove}
                  >
                    <Trash2 size={18} color={Colors.danger} />
                  </TouchableOpacity>
                </View>
              ))}

              <View style={styles.cartTotal}>
                <Text style={styles.cartTotalLabel}>Total:</Text>
                <Text style={styles.cartTotalAmount}>{formatPrice(cartTotal)}</Text>
              </View>
            </ScrollView>

            <View style={styles.cartActions}>
              <TouchableOpacity
                style={styles.clearCartButton}
                onPress={() => {
                  clearCart();
                  setIsCartModalVisible(false);
                }}
              >
                <Text style={styles.clearCartText}>Vaciar Carrito</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.checkoutButton} onPress={handleCheckout}>
                <CreditCard size={20} color={Colors.textOnGold} />
                <Text style={styles.checkoutButtonText}>Proceder al Pago</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    gap: 8,
  },
  loadingText: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 12,
    textAlign: 'center',
  },
  loadingHint: {
    color: Colors.textLight,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  header: {
    paddingBottom: 20,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
    marginBottom: 16,
    marginTop: 20,
  },
  headerTabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
  },
  headerTab: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    gap: 4,
  },
  headerTabActive: {
    backgroundColor: Colors.surfaceLight,
  },
  headerTabText: {
    fontSize: 11,
    color: Colors.textLight,
    fontWeight: '500',
  },
  headerTabTextActive: {
    color: Colors.text,
    fontWeight: '600',
  },
  content: {
    flex: 1,
  },
  calendarContainer: {
    backgroundColor: Colors.surface,
    margin: 12,
    borderRadius: 16,
    padding: 12,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  calendarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  calendarMonth: {
    fontSize: 17,
    fontWeight: '600',
    color: Colors.text,
  },
  calendarWeekdays: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  calendarWeekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    color: Colors.textLight,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calendarDay: {
    width: '14.28%',
    // Antes `aspectRatio: 1`: en un teléfono la celda medía ~46px y la
    // grilla del mes se comía media pantalla. Con altura fija la grilla
    // ocupa la mitad y la agenda del día queda a la vista.
    height: 34,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  calendarDayToday: {
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 8,
  },
  calendarDaySelected: {
    backgroundColor: Colors.gold,
    borderRadius: 8,
  },
  calendarDayOtherMonth: {
    opacity: 0.45,
  },
  calendarDayText: {
    fontSize: 13,
    color: Colors.text,
  },
  calendarDayTextToday: {
    color: Colors.text,
    fontWeight: '600',
  },
  calendarDayTextSelected: {
    color: Colors.textOnGold,
    fontWeight: '700',
  },
  calendarDayTextOtherMonth: {
    color: Colors.textLight,
  },
  calendarDayDot: {
    position: 'absolute',
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.accent,
  },
  selectedDateSection: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  selectedDateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  selectedDateTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
  },
  selectedDateHeaderText: {
    flex: 1,
    marginRight: 12,
  },
  agendaHint: {
    fontSize: 12,
    // Colors.text y no textMuted: el gradiente de fondo va de #0f1a24 a
    // #357188 y el textoMuted (#9fb0bf) queda en 2.47:1 sobre el stop más
    // claro. Colors.text llega a 4.886:1 en el peor punto del degradado.
    color: Colors.text,
    fontWeight: '500',
    marginTop: 2,
  },
  addEventButton: {
    // Gold: `Colors.primary` sobre la card = 1.18:1 (el "+" era invisible).
    backgroundColor: Colors.gold,
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  noEventsContainer: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  noEventsText: {
    fontSize: 14,
    color: Colors.textLight,
    marginTop: 12,
  },
  eventCard: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    overflow: 'hidden',
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  eventCover: {
    width: '100%',
    height: 120,
    borderRadius: 10,
    marginBottom: 12,
    backgroundColor: Colors.surfaceStrong,
  },
  eventHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  eventTime: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  eventTimeText: {
    fontSize: 12,
    color: Colors.text,
    fontWeight: '500',
  },
  eventActions: {
    flexDirection: 'row',
    gap: 12,
  },
  eventTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  eventDescription: {
    fontSize: 14,
    color: Colors.textLight,
    lineHeight: 20,
    marginBottom: 12,
  },
  eventDetails: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 12,
  },
  eventDetail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  eventDetailText: {
    fontSize: 12,
    color: Colors.textLight,
  },
  eventTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  eventTag: {
    backgroundColor: Colors.surfaceStrong,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  eventTagText: {
    fontSize: 11,
    color: Colors.text,
    fontWeight: '500',
  },
  eventTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  ownEventBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  ownEventBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text,
  },
  organizerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: '46%',
  },
  organizerBadgeText: {
    fontSize: 11,
    color: Colors.textLight,
    flexShrink: 1,
  },
  eventFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  reserveButton: {
    flexDirection: 'row',
    // Gold: `Colors.primary` sobre la card = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    gap: 6,
  },
  reserveButtonText: {
    color: Colors.textOnGold,
    fontSize: 14,
    fontWeight: '600',
  },
  reservedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reservedText: {
    fontSize: 14,
    color: Colors.success,
    fontWeight: '500',
  },
  fullBadge: {
    backgroundColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  fullText: {
    fontSize: 12,
    color: Colors.textLight,
    fontWeight: '500',
  },
  sectionContainer: {
    padding: 16,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 16,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyStateText: {
    fontSize: 16,
    color: Colors.textLight,
    marginTop: 12,
    marginBottom: 24,
  },
  createFirstEventButton: {
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  createFirstEventText: {
    color: Colors.textOnGold,
    fontSize: 14,
    fontWeight: '600',
  },
  reservationCard: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  reservationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  reservationTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
  },
  reservationStatus: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  reservationStatusConfirmed: {
    backgroundColor: Colors.success + '20',
  },
  reservationStatusPending: {
    backgroundColor: Colors.warning + '20',
  },
  reservationStatusText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.text,
  },
  reservationDetails: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 12,
  },
  reservationDetail: {
    fontSize: 12,
    color: Colors.textLight,
  },
  cancelReservationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cancelReservationText: {
    fontSize: 14,
    color: Colors.danger,
    fontWeight: '500',
  },
  payReservationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.gold,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 10,
    marginBottom: 8,
  },
  payReservationText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
  settingItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
  },
  settingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  settingInfo: {
    flex: 1,
  },
  settingTitle: {
    fontSize: 16,
    fontWeight: '500',
    color: Colors.text,
    marginBottom: 2,
  },
  settingDescription: {
    fontSize: 12,
    color: Colors.textLight,
  },
  cartButton: {
    position: 'absolute',
    bottom: 20,
    right: 20,
    // Gold: FAB sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5,
  },
  cartBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: Colors.error,
    width: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cartBadgeText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: Colors.panel,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
  },
  modalBody: {
    padding: 20,
  },
  inputGroup: {
    marginBottom: 20,
  },
  inputGroupHalf: {
    flex: 1,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 12,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    color: Colors.text,
    backgroundColor: Colors.panelElevated,
  },
  textArea: {
    minHeight: 100,
    textAlignVertical: 'top',
  },
  categoryChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.border,
    marginRight: 8,
    backgroundColor: Colors.panelElevated,
  },
  categoryChipActive: {
    // Gold: `Colors.primary` sobre la card = 1.18:1 (categoría elegida invisible).
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  categoryChipText: {
    fontSize: 14,
    color: Colors.textLight,
  },
  categoryChipTextActive: {
    color: Colors.textOnGold,
    fontWeight: '500',
  },
  switchGroup: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  switchLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  switchLabel: {
    fontSize: 16,
    color: Colors.text,
  },
  saveButton: {
    // Gold: `Colors.primary` sobre el modal = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    margin: 20,
    marginTop: 0,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveButtonText: {
    color: Colors.textOnGold,
    fontSize: 16,
    fontWeight: '600',
  },
  cartItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  cartItemInfo: {
    flex: 1,
  },
  cartItemTitle: {
    fontSize: 16,
    fontWeight: '500',
    color: Colors.text,
    marginBottom: 4,
  },
  cartItemDetails: {
    fontSize: 12,
    color: Colors.textLight,
    marginBottom: 4,
  },
  cartItemPrice: {
    fontSize: 14,
    color: Colors.text,
    fontWeight: '600',
  },
  cartItemRemove: {
    padding: 8,
  },
  cartTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 20,
    paddingBottom: 10,
  },
  cartTotalLabel: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
  },
  cartTotalAmount: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.text,
  },
  cartActions: {
    flexDirection: 'row',
    padding: 20,
    gap: 12,
  },
  clearCartButton: {
    flex: 1,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.error,
    alignItems: 'center',
  },
  clearCartText: {
    color: Colors.danger,
    fontSize: 16,
    fontWeight: '600',
  },
  checkoutButton: {
    flex: 2,
    flexDirection: 'row',
    // Gold: `Colors.primary` sobre la barra = 1.05:1 (invisible).
    backgroundColor: Colors.gold,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  checkoutButtonText: {
    color: Colors.textOnGold,
    fontSize: 16,
    fontWeight: '600',
  },
});