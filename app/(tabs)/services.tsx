import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Linking, ActivityIndicator, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Calendar, DollarSign, Users, Bell, MessageSquare, Clock, CreditCard, ChevronRight, AlertCircle, CheckCircle, Plus, QrCode, Building, RefreshCw } from 'lucide-react-native';
import { useUser } from '@/hooks/user-store';
import { useCalendar } from '@/hooks/calendar-store';
import { useNotifications, Notification } from '@/hooks/notification-store';
import { Colors } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';
import { formatDateAR } from '@/utils/date';

import { router } from 'expo-router';

type ServiceSection = 'overview' | 'calendar' | 'reservations' | 'notifications';
type ReservationTab = 'pending' | 'confirmed' | 'closed';

/** Fecha legible de una notificación ("Hace 5 min", "12/11, 18:30"). */
function formatNotificationTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Recién ahora';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `Hace ${diffDays} d`;
  return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
}

/** Etiquetas y colores por estado de reserva (máquina de estados del backend). */
const RESERVATION_STATUS_META: Record<
  string,
  { label: string; color: string }
> = {
  pending: { label: 'Pendiente de aprobación', color: Colors.warning },
  approved: { label: 'Aprobada · falta el pago', color: Colors.secondaryLight },
  confirmed: { label: 'Confirmada', color: Colors.successText },
  rejected: { label: 'Rechazada', color: Colors.danger },
  cancelled: { label: 'Cancelada', color: Colors.textLight },
};

export default function ServicesScreen() {
  const insets = useSafeAreaInsets();
  const { currentUser } = useUser();
  const {
    events,
    userEvents,
    upcomingEvents,
    providerReservations,
    approveReservation,
    rejectReservation,
    confirmReservation,
    checkoutReservation,
    refreshProviderReservations,
  } = useCalendar();
  const [activeSection, setActiveSection] = useState<ServiceSection>('overview');
  const [reservationTab, setReservationTab] = useState<ReservationTab>('pending');
  const [busyReservationId, setBusyReservationId] = useState<string | null>(null);
  const [refreshingReservations, setRefreshingReservations] = useState(false);


  // Calculate real stats from calendar events
  const stats = {
    totalEarnings: userEvents.reduce((sum, event) => sum + (event.price * event.currentParticipants), 0),
    totalBookings: userEvents.reduce((sum, event) => sum + event.currentParticipants, 0),
    activeServices: userEvents.length,
  };

  // ── Reservas reales del organizador (API, sin mocks) ─────────────────────
  const pendingReservations = providerReservations.filter(
    (reservation) =>
      reservation.status === 'pending' || reservation.status === 'approved'
  );
  const confirmedReservations = providerReservations.filter(
    (reservation) => reservation.status === 'confirmed'
  );
  const closedReservations = providerReservations.filter(
    (reservation) =>
      reservation.status === 'rejected' || reservation.status === 'cancelled'
  );

  const reservationsByTab: Record<
    ReservationTab,
    typeof providerReservations
  > = {
    pending: pendingReservations,
    confirmed: confirmedReservations,
    closed: closedReservations,
  };

  const visibleReservations = reservationsByTab[reservationTab];

  /**
   * Etiqueta de la cantidad según el tipo de ítem del checkout unificado
   * (lugares, turnos, unidades o noches).
   */
  const reservationQuantityLabel = (reservation: any) => {
    const labels: Record<string, [string, string]> = {
      event: ['lugar', 'lugares'],
      service: ['turno', 'turnos'],
      product: ['unidad', 'unidades'],
      lodging: ['noche', 'noches'],
    };
    const pair = labels[reservation?.itemType] ?? ['lugar', 'lugares'];
    return reservation?.numberOfSpots === 1 ? pair[0] : pair[1];
  };

  const formatReservationDate = (reservation: any) => {
    // El checkout es unificado: la fecha puede venir del snapshot genérico
    // del ítem (servicio, alojamiento) o del evento.
    const date = reservation?.itemDate || reservation?.event?.date;
    const time = reservation?.itemTime || reservation?.event?.startTime;
    if (!date) return 'Fecha a confirmar';
    const label = formatDateAR(date);
    if (!label) return 'Fecha a confirmar';
    return time ? `${label} · ${time}` : label;
  };

  const {
    notifications: inboxNotifications,
    unreadCount: unreadNotifications,
    markAsRead: markNotificationRead,
    markAllAsRead: markAllNotificationsRead,
  } = useNotifications();

  // ── Acciones sobre las reservas ─────────────────────────────────────────
  const handleApproveReservation = async (reservationId: string) => {
    setBusyReservationId(reservationId);
    try {
      const result: any = await approveReservation(reservationId);
      if (result?.warning) {
        Alert.alert('Reserva aprobada', result.warning);
      } else {
        Alert.alert(
          'Reserva aprobada',
          'Le enviamos el link de pago al cliente por email.'
        );
      }
    } catch (error: any) {
      Alert.alert(
        'No se pudo aprobar',
        error?.message || 'Intentá de nuevo en un momento.'
      );
    } finally {
      setBusyReservationId(null);
    }
  };

  const handleRejectReservation = (reservationId: string) => {
    Alert.alert(
      'Rechazar reserva',
      '¿Seguro que querés rechazarla? Le avisamos al cliente por email.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Rechazar',
          style: 'destructive',
          onPress: async () => {
            setBusyReservationId(reservationId);
            try {
              await rejectReservation(reservationId);
              Alert.alert('Reserva rechazada', 'Le avisamos al cliente por email.');
            } catch (error: any) {
              Alert.alert(
                'No se pudo rechazar',
                error?.message || 'Intentá de nuevo en un momento.'
              );
            } finally {
              setBusyReservationId(null);
            }
          },
        },
      ]
    );
  };

  const handleCheckoutReservation = async (reservationId: string) => {
    setBusyReservationId(reservationId);
    try {
      const result: any = await checkoutReservation(reservationId);
      const url = result?.init_point || result?.checkout_url;
      if (!url) {
        Alert.alert(
          'Sin link de pago',
          'No se pudo generar el link de MercadoPago. Intentá de nuevo.'
        );
        return;
      }
      await Linking.openURL(url);
    } catch (error: any) {
      Alert.alert(
        'No se pudo generar el link',
        error?.message || 'Intentá de nuevo en un momento.'
      );
    } finally {
      setBusyReservationId(null);
    }
  };

  const handleConfirmReservation = (reservationId: string) => {
    Alert.alert(
      'Marcar como pagada',
      'Usá esto solo si el cliente ya pagó y el webhook no llegó.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Confirmar',
          onPress: async () => {
            setBusyReservationId(reservationId);
            try {
              await confirmReservation(reservationId);
              Alert.alert(
                'Reserva confirmada',
                'Se liberó el cupo y le enviamos el email de confirmación.'
              );
            } catch (error: any) {
              Alert.alert(
                'No se pudo confirmar',
                error?.message || 'Intentá de nuevo en un momento.'
              );
            } finally {
              setBusyReservationId(null);
            }
          },
        },
      ]
    );
  };

  const handleRefreshReservations = async () => {
    setRefreshingReservations(true);
    try {
      await refreshProviderReservations();
    } catch (error: any) {
      Alert.alert(
        'No se pudieron actualizar',
        error?.message || 'Revisá tu conexión e intentá de nuevo.'
      );
    } finally {
      setRefreshingReservations(false);
    }
  };

  const renderSectionButton = (section: ServiceSection, icon: React.ReactNode, title: string, subtitle: string, highlight?: boolean) => {
    if (!section.trim()) return null;
    
    return (
      <TouchableOpacity 
        style={[styles.sectionButton, highlight && styles.sectionButtonHighlight]}
        onPress={() => setActiveSection(section)}
        testID={`section-${section}`}
      >
        <View style={[styles.sectionIcon, highlight && styles.sectionIconHighlight]}>
          {icon}
        </View>
        <View style={styles.sectionInfo}>
          <Text style={styles.sectionButtonTitle}>{title}</Text>
          <Text style={styles.sectionButtonSubtitle}>{subtitle}</Text>
        </View>
        <ChevronRight size={20} color={Colors.textLight} />
      </TouchableOpacity>
    );
  };

  const renderOverview = () => (
    <View style={styles.overviewContainer}>
      <View style={styles.quickActions}>
        {renderSectionButton('calendar', <Calendar size={24} color={Colors.text} />, 'Mi Calendario', 'Ver disponibilidad y eventos', false)}
        {renderSectionButton('reservations', <Clock size={24} color={Colors.secondary} />, 'Administrar Reservas', pendingReservations.length === 1 ? '1 reserva pendiente' : `${pendingReservations.length} reservas pendientes`, true)}
        {renderSectionButton('notifications', <Bell size={24} color={Colors.warning} />, 'Notificaciones', unreadNotifications > 0 ? `${unreadNotifications} nuevas notificaciones` : 'Todo leído', unreadNotifications > 0)}

        <TouchableOpacity
          style={styles.sectionButton}
          onPress={() => router.push('/mis-espacios')}
          testID="section-mis-espacios"
        >
          <View style={styles.sectionIcon}>
            <Building size={24} color={Colors.accent} />
          </View>
          <View style={styles.sectionInfo}>
            <Text style={styles.sectionButtonTitle}>Mis Espacios Co-Work</Text>
            <Text style={styles.sectionButtonSubtitle}>Arrienda partes de tu espacio</Text>
          </View>
          <ChevronRight size={20} color={Colors.textLight} />
        </TouchableOpacity>
      </View>

      <View style={styles.recentActivity}>
        <Text style={styles.sectionTitle}>Actividad Reciente</Text>
        {providerReservations.slice(0, 2).map((reservation) => {
          const meta = RESERVATION_STATUS_META[reservation.status] ?? {
            label: reservation.status,
            color: Colors.textLight,
          };
          return (
            <View key={reservation.id} style={styles.activityCard}>
              <View style={styles.activityIcon}>
                <Clock size={20} color={Colors.text} />
              </View>
              <View style={styles.activityContent}>
                <Text style={styles.activityTitle}>
                  {reservation.itemTitle || reservation.event?.title || 'Reserva'}
                </Text>
                <Text style={styles.activitySubtitle}>
                  {reservation.user?.name || 'Invitado'} ·{' '}
                  {formatReservationDate(reservation)}
                </Text>
              </View>
              <View style={[styles.statusBadge, { borderColor: meta.color }]}>
                <Text style={[styles.statusBadgeText, { color: meta.color }]}>
                  {meta.label}
                </Text>
              </View>
            </View>
          );
        })}
        {providerReservations.length === 0 && (
          <View style={styles.emptyEventsContainer}>
            <Clock size={40} color={Colors.border} />
            <Text style={styles.emptyEventsText}>
              Todavía no recibiste reservas
            </Text>
            <Text style={styles.emptyEventsSubtext}>
              Cuando alguien reserve uno de tus eventos, aparece acá.
            </Text>
          </View>
        )}
      </View>
    </View>
  );

  const renderCalendar = () => (
    <View style={styles.sectionContainer}>
        <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
          <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
          <Text style={styles.backButtonText}>Volver</Text>
        </TouchableOpacity>
        
        <View style={styles.sectionHeaderWithAction}>
          <Text style={styles.sectionTitle}>Mi Calendario</Text>
          <TouchableOpacity 
            style={styles.addEventButton}
            onPress={() => router.push('/create-action?type=event')}
          >
            <Plus size={20} color={Colors.white} />
            <Text style={styles.addEventButtonText}>Agregar Evento</Text>
          </TouchableOpacity>
        </View>
        
        <TouchableOpacity 
          style={styles.primaryButton}
          onPress={() => router.push('/calendar')}
        >
          <Calendar size={20} color={Colors.textOnGold} />
          <Text style={styles.primaryButtonText}>Abrir Calendario Completo</Text>
        </TouchableOpacity>

        <View style={styles.calendarStats}>
          <View style={styles.calendarStatCard}>
            <Text style={styles.calendarStatValue}>{userEvents.length}</Text>
            <Text style={styles.calendarStatLabel}>Eventos creados</Text>
          </View>
          <View style={styles.calendarStatCard}>
            <Text style={styles.calendarStatValue}>{upcomingEvents.length}</Text>
            <Text style={styles.calendarStatLabel}>Próximos eventos</Text>
          </View>
        </View>

        <Text style={styles.subsectionTitle}>Próximos Eventos</Text>
        {upcomingEvents.length > 0 ? (
          upcomingEvents.map((event) => (
            <View key={event.id} style={styles.eventCard}>
              <View style={styles.eventTime}>
                <Text style={styles.eventTimeText}>{event.startTime}</Text>
                <Text style={styles.eventDateText}>{formatDateAR(event.date)}</Text>
              </View>
              <View style={styles.eventContent}>
                <Text style={styles.eventTitle}>{event.title}</Text>
                <Text style={styles.eventClient}>
                  {event.currentParticipants}/
                  {event.maxParticipants} inscritos
                </Text>
                <Text style={styles.eventPrice}>{formatPrice(event.price)}</Text>
              </View>
            </View>
          ))
        ) : (
          <View style={styles.emptyEventsContainer}>
            <Calendar size={48} color={Colors.border} />
            <Text style={styles.emptyEventsText}>No tienes eventos próximos</Text>
            <Text style={styles.emptyEventsSubtext}>Crea tu primer evento para comenzar</Text>
          </View>
        )}
      </View>
  );

  const renderReservations = () => (
    <View style={styles.sectionContainer}>
      <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
        <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
        <Text style={styles.backButtonText}>Volver</Text>
      </TouchableOpacity>

      <View style={styles.reservationsHeader}>
        <Text style={styles.sectionTitle}>Administrar Reservas</Text>
        <TouchableOpacity
          style={styles.refreshButton}
          onPress={handleRefreshReservations}
          disabled={refreshingReservations}
          testID="refresh-reservations"
        >
          {refreshingReservations ? (
            <ActivityIndicator size="small" color={Colors.text} />
          ) : (
            <RefreshCw size={18} color={Colors.text} />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.reservationTabs}>
        {([
          ['pending', 'Pendientes', pendingReservations.length],
          ['confirmed', 'Confirmadas', confirmedReservations.length],
          ['closed', 'Cerradas', closedReservations.length],
        ] as [ReservationTab, string, number][]).map(([key, label, count]) => (
          <TouchableOpacity
            key={key}
            style={[
              styles.reservationTab,
              reservationTab === key && styles.activeReservationTab,
            ]}
            onPress={() => setReservationTab(key)}
            testID={`reservation-tab-${key}`}
          >
            <Text
              style={
                reservationTab === key
                  ? styles.activeReservationTabText
                  : styles.reservationTabText
              }
            >
              {label} ({count})
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {visibleReservations.length === 0 ? (
        <View style={styles.emptyEventsContainer}>
          <Clock size={48} color={Colors.border} />
          <Text style={styles.emptyEventsText}>
            {reservationTab === 'pending'
              ? 'No tenés reservas pendientes'
              : reservationTab === 'confirmed'
                ? 'Todavía no hay reservas confirmadas'
                : 'No hay reservas rechazadas ni canceladas'}
          </Text>
          <Text style={styles.emptyEventsSubtext}>
            Las reservas que te hacen desde la app o desde la web aparecen acá.
          </Text>
        </View>
      ) : (
        visibleReservations.map((reservation) => {
          const meta = RESERVATION_STATUS_META[reservation.status] ?? {
            label: reservation.status,
            color: Colors.textLight,
          };
          const isBusy = busyReservationId === reservation.id;

          return (
            <View key={reservation.id} style={styles.reservationCard}>
              <View style={styles.reservationHeader}>
                <View style={styles.reservationHeaderText}>
                  <Text style={styles.reservationService}>
                    {reservation.itemTitle || reservation.event?.title || 'Reserva'}
                  </Text>
                  <Text style={styles.reservationClient}>
                    {reservation.user?.name || 'Invitado'}
                    {reservation.user?.email ? ` · ${reservation.user.email}` : ''}
                  </Text>
                </View>
                <Text style={styles.reservationPrice}>
                  {formatPrice(reservation.totalPrice)}
                </Text>
              </View>

              <View style={styles.reservationDetails}>
                <View style={styles.reservationDate}>
                  <Clock size={16} color={Colors.textLight} />
                  <Text style={styles.reservationDateText}>
                    {formatReservationDate(reservation)}
                  </Text>
                </View>
                <View
                  style={[
                    styles.reservationStatus,
                    { borderColor: meta.color },
                  ]}
                >
                  <Text
                    style={[styles.reservationStatusText, { color: meta.color }]}
                  >
                    {meta.label}
                  </Text>
                </View>
              </View>

              <Text style={styles.reservationSpots}>
                {reservation.numberOfSpots}{' '}
                {reservationQuantityLabel(reservation)}
                {reservation.paymentStatus === 'paid'
                  ? ' · pago confirmado'
                  : reservation.paymentStatus === 'free'
                    ? ' · sin costo'
                    : ''}
              </Text>

              <View style={styles.reservationActions}>
                {isBusy && (
                  <ActivityIndicator
                    size="small"
                    color={Colors.text}
                    style={styles.reservationSpinner}
                  />
                )}

                {reservation.status === 'pending' && !isBusy && (
                  <>
                    <TouchableOpacity
                      style={styles.acceptButton}
                      onPress={() => handleApproveReservation(reservation.id)}
                      testID={`approve-reservation-${reservation.id}`}
                    >
                      <CheckCircle size={16} color={Colors.white} />
                      <Text style={styles.acceptButtonText}>Aprobar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.declineButton}
                      onPress={() => handleRejectReservation(reservation.id)}
                      testID={`reject-reservation-${reservation.id}`}
                    >
                      <AlertCircle size={16} color={Colors.danger} />
                      <Text style={styles.declineButtonText}>Rechazar</Text>
                    </TouchableOpacity>
                  </>
                )}

                {reservation.status === 'approved' && !isBusy && (
                  <>
                    <TouchableOpacity
                      style={styles.acceptButton}
                      onPress={() => handleCheckoutReservation(reservation.id)}
                      testID={`checkout-reservation-${reservation.id}`}
                    >
                      <CreditCard size={16} color={Colors.white} />
                      <Text style={styles.acceptButtonText}>Cobrar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.messageButton}
                      onPress={() => handleConfirmReservation(reservation.id)}
                      testID={`confirm-reservation-${reservation.id}`}
                    >
                      <CheckCircle size={16} color={Colors.text} />
                      <Text style={styles.messageButtonText}>Marcar pagada</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.declineButton}
                      onPress={() => handleRejectReservation(reservation.id)}
                    >
                      <AlertCircle size={16} color={Colors.danger} />
                      <Text style={styles.declineButtonText}>Rechazar</Text>
                    </TouchableOpacity>
                  </>
                )}

                {reservation.status === 'confirmed' && (
                  <TouchableOpacity
                    style={styles.messageButton}
                    onPress={() => router.push('/(tabs)/messages')}
                  >
                    <MessageSquare size={16} color={Colors.text} />
                    <Text style={styles.messageButtonText}>Enviar Mensaje</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })
      )}
    </View>
  );

  const renderNotifications = () => (
    <View style={styles.sectionContainer}>
      <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
        <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
        <Text style={styles.backButtonText}>Volver</Text>
      </TouchableOpacity>
      
      <View style={styles.sectionHeaderWithAction}>
        <Text style={styles.sectionTitle}>Notificaciones</Text>
        {unreadNotifications > 0 && (
          <TouchableOpacity
            style={styles.markAllButton}
            onPress={() => markAllNotificationsRead()}
            testID="mark-all-notifications"
          >
            <Text style={styles.markAllButtonText}>Marcar todo leído</Text>
          </TouchableOpacity>
        )}
      </View>

      {inboxNotifications.length === 0 ? (
        <View style={styles.emptyEventsContainer}>
          <Bell size={32} color={Colors.textLight} />
          <Text style={styles.emptyEventsText}>No tenés notificaciones</Text>
          <Text style={styles.emptyEventsSubtext}>
            Vas a enterarte acá cuando haya reservas o pagos nuevos.
          </Text>
        </View>
      ) : (
        inboxNotifications.map((notification: Notification) => (
          <TouchableOpacity
            key={notification.id}
            style={[
              styles.notificationCard,
              !notification.read && styles.notificationUnread,
            ]}
            onPress={() => {
              if (!notification.read) markNotificationRead(notification.id);
            }}
            testID={`notification-${notification.id}`}
          >
            <View
              style={[
                styles.notificationIcon,
                notification.type === 'reservation' && styles.notificationIconBooking,
                notification.type === 'payment' && styles.notificationIconPayment,
                notification.type === 'warning' && styles.notificationIconReminder,
                notification.type === 'error' && styles.notificationIconReview,
              ]}
            >
              {notification.type === 'payment' ? (
                <DollarSign size={20} color={Colors.white} />
              ) : notification.type === 'warning' ? (
                // Ámbar: blanco = 2.2:1 → tinta (6.5:1).
                <Clock size={20} color={Colors.textOnGold} />
              ) : notification.type === 'success' ? (
                <CheckCircle size={20} color={Colors.white} />
              ) : notification.type === 'error' ? (
                // Gold: blanco = 1.63:1 → tinta (8.9:1).
                <AlertCircle size={20} color={Colors.textOnGold} />
              ) : (
                <Calendar size={20} color={Colors.white} />
              )}
            </View>
            <View style={styles.notificationContent}>
              <View style={styles.notificationHeader}>
                <Text style={styles.notificationTitle}>{notification.title}</Text>
                {!notification.read && <View style={styles.unreadDot} />}
              </View>
              <Text style={styles.notificationMessage}>{notification.message}</Text>
              <Text style={styles.notificationTime}>
                {formatNotificationTime(notification.created_at)}
              </Text>
            </View>
          </TouchableOpacity>
        ))
      )}
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {activeSection === 'overview' ? (
        <ScrollView style={styles.scrollContainer} showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <View style={styles.headerContent}>
              <View style={styles.greeting}>
                <Text style={styles.headerTitle}>Mis Servicios</Text>
                <Text style={styles.headerSubtitle}>Centro de gestión integral</Text>
              </View>
              
              <TouchableOpacity 
                style={styles.qrButton}
                onPress={() => router.push('/qr-scanner')}
                testID="qr-scanner-button"
              >
                <QrCode size={24} color={Colors.textOnGold} />
              </TouchableOpacity>
              
              <View style={styles.statsContainer}>
                <View style={styles.statItem}>
                  <DollarSign size={20} color={Colors.textOnGold} />
                  <Text style={styles.statValue}>${stats.totalEarnings}</Text>
                  <Text style={styles.statLabel}>Ganancias</Text>
                </View>
                <View style={styles.statItem}>
                  <Users size={20} color={Colors.textOnGold} />
                  <Text style={styles.statValue}>{stats.totalBookings}</Text>
                  <Text style={styles.statLabel}>Reservas</Text>
                </View>
                <View style={styles.statItem}>
                  <Bell size={20} color={Colors.textOnGold} />
                  <Text style={styles.statValue}>{unreadNotifications}</Text>
                  <Text style={styles.statLabel}>Notificaciones</Text>
                </View>
                <View style={styles.statItem}>
                  <Calendar size={20} color={Colors.textOnGold} />
                  <Text style={styles.statValue}>{stats.activeServices}</Text>
                  <Text style={styles.statLabel}>Activos</Text>
                </View>
              </View>
            </View>
          </View>

          <View style={styles.content}>
            {renderOverview()}
          </View>
        </ScrollView>
      ) : (
        <View style={styles.fullContainer}>
          <View style={styles.header}>
            <View style={styles.headerContent}>
              <View style={styles.greeting}>
                <Text style={styles.headerTitle}>Mis Servicios</Text>
                <Text style={styles.headerSubtitle}>Centro de gestión integral</Text>
              </View>
              
              <TouchableOpacity 
                style={styles.qrButton}
                onPress={() => router.push('/qr-scanner')}
                testID="qr-scanner-button"
              >
                <QrCode size={24} color={Colors.textOnGold} />
              </TouchableOpacity>
            </View>
          </View>
          
          {activeSection === 'calendar' && (
            <ScrollView style={styles.sectionScrollContainer} showsVerticalScrollIndicator={false}>
              {renderCalendar()}
            </ScrollView>
          )}
          {activeSection === 'reservations' && (
            <ScrollView style={styles.sectionScrollContainer} showsVerticalScrollIndicator={false}>
              {renderReservations()}
            </ScrollView>
          )}
          {activeSection === 'notifications' && (
            <ScrollView style={styles.sectionScrollContainer} showsVerticalScrollIndicator={false}>
              {renderNotifications()}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollContainer: {
    flex: 1,
  },
  header: {
    backgroundColor: Colors.surface,
    paddingBottom: 20,
    paddingTop: 20,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    zIndex: 1,
    position: 'relative',
  },
  greeting: {
    marginBottom: 24,
  },

  headerTitle: {
    fontSize: 24,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    color: Colors.textLight,
    marginBottom: 20,
  },
  statsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: Colors.gold,
    borderRadius: 16,
    padding: 16,
    marginHorizontal: 4,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  statItem: {
    alignItems: 'center',
    flex: 1,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.textOnGold,
    marginTop: 4,
  },
  statLabel: {
    fontSize: 12,
    color: Colors.textOnGold,
    opacity: 0.9,
    marginTop: 2,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    marginHorizontal: 16,
    marginTop: -10,
    borderRadius: 25,
    padding: 4,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: 20,
  },
  activeTab: {
    // Gold: `Colors.primary` sobre la pestaña (vidrio) = ~1.05:1 (invisible).
    backgroundColor: Colors.gold,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textLight,
  },
  activeTabText: {
    color: Colors.textOnGold,
  },
  content: {
    flex: 1,
    paddingTop: 20,
    minHeight: '100%',
    backgroundColor: Colors.background,
  },
  servicesSection: {
    paddingHorizontal: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
  },
  addButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  serviceCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 16,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
    overflow: 'hidden',
  },
  serviceImage: {
    width: '100%',
    height: 120,
  },
  serviceContent: {
    padding: 16,
  },
  serviceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  serviceTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
    marginRight: 8,
  },
  servicePrice: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
  },
  serviceDescription: {
    fontSize: 14,
    color: Colors.textLight,
    lineHeight: 20,
    marginBottom: 12,
  },
  serviceFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  serviceRating: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ratingText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    marginLeft: 4,
  },
  reviewCount: {
    fontSize: 12,
    color: Colors.textLight,
    marginLeft: 4,
  },
  serviceStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.success,
  },
  statusText: {
    fontSize: 12,
    color: Colors.textLight,
    fontWeight: '500',
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 8,
  },
  emptyDescription: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
    paddingHorizontal: 20,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 25,
    gap: 8,
  },
  emptyButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  bookingsSection: {
    paddingHorizontal: 16,
  },
  bookingCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 16,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  bookingImage: {
    width: 80,
    height: 80,
  },
  bookingContent: {
    flex: 1,
    padding: 16,
  },
  bookingTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  bookingProvider: {
    fontSize: 14,
    color: Colors.text,
    marginBottom: 4,
  },
  bookingDate: {
    fontSize: 14,
    color: Colors.textLight,
    marginBottom: 8,
  },
  bookingFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bookingPrice: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
  },
  bookingStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  overviewContainer: {
    paddingHorizontal: 16,
  },
  quickActions: {
    marginBottom: 24,
  },
  sectionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  sectionButtonHighlight: {
    borderWidth: 2,
    borderColor: Colors.gold,
    backgroundColor: Colors.surfaceStrong,
  },
  sectionIcon: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  sectionIconHighlight: {
    backgroundColor: Colors.gold + '20',
  },
  sectionInfo: {
    flex: 1,
  },
  sectionButtonTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  sectionButtonSubtitle: {
    fontSize: 14,
    color: Colors.textLight,
  },
  recentActivity: {
    marginBottom: 24,
  },
  activityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  activityIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary + '20',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  activityContent: {
    flex: 1,
  },
  activityTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  activitySubtitle: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusConfirmed: {
    backgroundColor: Colors.success + '20',
  },
  statusPending: {
    backgroundColor: Colors.warning + '20',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text,
  },
  sectionContainer: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  backButtonText: {
    fontSize: 16,
    color: Colors.text,
    marginLeft: 4,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    borderRadius: 12,
    padding: 16,
    marginVertical: 16,
    gap: 8,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  markAllButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  markAllButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.primary,
  },
  calendarStats: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  calendarStatCard: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
  },
  calendarStatValue: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.text,
  },
  calendarStatLabel: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 4,
  },
  subsectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 12,
    marginTop: 8,
  },
  eventCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    marginHorizontal: 2,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  eventTime: {
    width: 60,
    alignItems: 'center',
    marginRight: 16,
  },
  eventTimeText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  eventDateText: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 2,
  },
  eventContent: {
    flex: 1,
  },
  eventTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  eventClient: {
    fontSize: 14,
    color: Colors.textLight,
    marginTop: 2,
  },
  eventPrice: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.success,
    marginTop: 4,
  },
  reservationTabs: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  reservationTab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  activeReservationTab: {
    backgroundColor: Colors.surface,
  },
  reservationTabText: {
    fontSize: 14,
    color: Colors.textLight,
  },
  activeReservationTabText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  reservationCard: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  reservationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 12,
  },
  reservationHeaderText: {
    flex: 1,
  },
  reservationService: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  reservationClient: {
    fontSize: 14,
    color: Colors.text,
    marginTop: 2,
  },
  reservationSpots: {
    fontSize: 12,
    color: Colors.textLight,
    marginBottom: 12,
  },
  reservationSpinner: {
    marginRight: 4,
  },
  reservationsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  refreshButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
  },
  reservationPrice: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.success,
  },
  reservationDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  reservationDate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reservationDateText: {
    fontSize: 14,
    color: Colors.textLight,
  },
  reservationStatus: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  reservationStatusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  reservationActions: {
    flexDirection: 'row',
    gap: 8,
  },
  acceptButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.success,
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  acceptButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.white,
  },
  declineButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.error,
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  declineButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.danger,
  },
  messageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary + '20',
    borderRadius: 8,
    padding: 8,
    gap: 4,
  },
  messageButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  notificationCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  notificationUnread: {
    backgroundColor: Colors.gold + '20',
  },
  notificationIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  notificationIconBooking: {
    // El disco del ícono: `Colors.primary` sobre la card = 1.18:1 (invisible).
    backgroundColor: Colors.primaryDark,
  },
  notificationIconPayment: {
    backgroundColor: Colors.success,
  },
  notificationIconReminder: {
    backgroundColor: Colors.warning,
  },
  notificationIconReview: {
    backgroundColor: Colors.gold,
  },
  notificationContent: {
    flex: 1,
  },
  notificationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  notificationTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.error,
  },
  notificationMessage: {
    fontSize: 14,
    color: Colors.textLight,
    marginBottom: 4,
  },
  notificationTime: {
    fontSize: 12,
    color: Colors.textLight,
  },
  rotatedIcon: {
    transform: [{ rotate: '180deg' }],
  },
  fullContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  sectionScrollContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  sectionHeaderWithAction: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  addEventButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2D8B8B',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
    shadowColor: '#2D8B8B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  addEventButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.white,
  },
  emptyEventsContainer: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
  },
  emptyEventsText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginTop: 12,
    textAlign: 'center',
  },
  emptyEventsSubtext: {
    fontSize: 14,
    color: Colors.textLight,
    marginTop: 4,
    textAlign: 'center',
  },
  qrButton: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    // Gold: FAB `Colors.primary` sobre el fondo = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
});