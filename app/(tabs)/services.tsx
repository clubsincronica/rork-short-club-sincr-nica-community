import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Linking, ActivityIndicator, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Star, Calendar, DollarSign, Users, ShoppingCart, Bell, MessageSquare, Clock, CreditCard, ChevronRight, Package, TrendingUp, AlertCircle, CheckCircle, Plus, QrCode, Building, RefreshCw } from 'lucide-react-native';
import { useUser } from '@/hooks/user-store';
import { useCalendar } from '@/hooks/calendar-store';
import { Colors } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';

import { router } from 'expo-router';

type ServiceSection = 'overview' | 'calendar' | 'reservations' | 'cart' | 'followup' | 'notifications';
type ReservationTab = 'pending' | 'confirmed' | 'closed';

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
    averageRating: 4.9, // This would come from reviews in a real app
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

  const formatReservationDate = (reservation: any) => {
    const date = reservation?.event?.date;
    const time = reservation?.event?.startTime;
    if (!date) return 'Fecha a confirmar';
    const [y, m, d] = String(date).split('-').map(Number);
    const parsed = y && m && d ? new Date(y, m - 1, d) : new Date(date);
    if (Number.isNaN(parsed.getTime())) return 'Fecha a confirmar';
    const label = parsed.toLocaleDateString('es-AR', {
      day: 'numeric',
      month: 'short',
    });
    return time ? `${label} · ${time}` : label;
  };

  const cartItems = [
    { id: '1', service: 'Curso de Mindfulness', price: 250, quantity: 1, provider: 'Centro Luz' },
    { id: '2', service: 'Kit de Cristales', price: 45, quantity: 2, provider: 'Tienda Mística' },
  ];

  const notifications = [
    { id: '1', type: 'booking', title: 'Nueva Reserva', message: 'María García reservó una sesión de Reiki', time: 'Hace 5 min', unread: true },
    { id: '2', type: 'payment', title: 'Pago Recibido', message: 'Has recibido $120 por Terapia Holística', time: 'Hace 2 horas', unread: true },
    { id: '3', type: 'reminder', title: 'Recordatorio', message: 'Tienes una sesión en 30 minutos', time: 'Hace 3 horas', unread: false },
    { id: '4', type: 'review', title: 'Nueva Reseña', message: 'Juan dejó una reseña de 5 estrellas', time: 'Ayer', unread: false },
  ];

  const followUpClients = [
    { id: '1', name: 'Carlos Mendoza', lastSession: 'Hace 1 semana', service: 'Coaching Personal', notes: 'Seguimiento sobre objetivos' },
    { id: '2', name: 'Laura Díaz', lastSession: 'Hace 2 semanas', service: 'Terapia de Sanación', notes: 'Verificar progreso' },
  ];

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
        {renderSectionButton('cart', <ShoppingCart size={24} color={Colors.accent} />, 'Carrito y Pagos', '2 items - $340', false)}
        {renderSectionButton('followup', <MessageSquare size={24} color={Colors.accentLight} />, 'Seguimiento', '2 clientes para contactar', false)}
        {renderSectionButton('notifications', <Bell size={24} color={Colors.warning} />, 'Notificaciones', '2 nuevas notificaciones', true)}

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
                  {reservation.event?.title || 'Reserva'}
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
            onPress={() => router.push('/add-event')}
          >
            <Plus size={20} color={Colors.white} />
            <Text style={styles.addEventButtonText}>Agregar Evento</Text>
          </TouchableOpacity>
        </View>
        
        <TouchableOpacity 
          style={styles.primaryButton}
          onPress={() => router.push('/calendar')}
        >
          <Calendar size={20} color={Colors.white} />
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
                <Text style={styles.eventDateText}>{event.date}</Text>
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
                    {reservation.event?.title || 'Reserva'}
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
                {reservation.numberOfSpots === 1 ? 'lugar' : 'lugares'}
                {reservation.paymentStatus === 'paid'
                  ? ' · pago confirmado'
                  : reservation.paymentStatus === 'free'
                    ? ' · evento gratuito'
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

  const renderCart = () => (
    <View style={styles.sectionContainer}>
      <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
        <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
        <Text style={styles.backButtonText}>Volver</Text>
      </TouchableOpacity>
      
      <Text style={styles.sectionTitle}>Carrito y Pagos</Text>
      
      <View style={styles.cartSummary}>
        <View style={styles.cartSummaryRow}>
          <Text style={styles.cartSummaryLabel}>Subtotal</Text>
          <Text style={styles.cartSummaryValue}>$340</Text>
        </View>
        <View style={styles.cartSummaryRow}>
          <Text style={styles.cartSummaryLabel}>Comisión plataforma</Text>
          <Text style={styles.cartSummaryValue}>-$34</Text>
        </View>
        <View style={[styles.cartSummaryRow, styles.cartSummaryTotal]}>
          <Text style={styles.cartTotalLabel}>Total a recibir</Text>
          <Text style={styles.cartTotalValue}>$306</Text>
        </View>
      </View>

      <TouchableOpacity 
        style={styles.primaryButton}
        onPress={() => router.push('/payment')}
      >
        <CreditCard size={20} color={Colors.white} />
        <Text style={styles.primaryButtonText}>Procesar Pago</Text>
      </TouchableOpacity>

      <Text style={styles.subsectionTitle}>Items en Carrito</Text>
      {cartItems.map(item => (
        <View key={item.id} style={styles.cartItem}>
          <View style={styles.cartItemIcon}>
            <Package size={20} color={Colors.text} />
          </View>
          <View style={styles.cartItemContent}>
            <Text style={styles.cartItemTitle}>{item.service}</Text>
            <Text style={styles.cartItemProvider}>{item.provider}</Text>
            <View style={styles.cartItemFooter}>
              <Text style={styles.cartItemQuantity}>Cantidad: {item.quantity}</Text>
              <Text style={styles.cartItemPrice}>${item.price * item.quantity}</Text>
            </View>
          </View>
        </View>
      ))}

      <View style={styles.paymentMethods}>
        <Text style={styles.subsectionTitle}>Métodos de Pago</Text>
        <TouchableOpacity style={styles.paymentMethod}>
          <CreditCard size={20} color={Colors.text} />
          <Text style={styles.paymentMethodText}>•••• 4242</Text>
          <View style={styles.defaultBadge}>
            <Text style={styles.defaultBadgeText}>Principal</Text>
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderFollowUp = () => (
    <View style={styles.sectionContainer}>
      <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
        <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
        <Text style={styles.backButtonText}>Volver</Text>
      </TouchableOpacity>
      
      <Text style={styles.sectionTitle}>Seguimiento de Clientes</Text>
      
      <View style={styles.followUpStats}>
        <View style={styles.followUpStatCard}>
          <TrendingUp size={20} color={Colors.success} />
          <Text style={styles.followUpStatValue}>92%</Text>
          <Text style={styles.followUpStatLabel}>Tasa de retención</Text>
        </View>
        <View style={styles.followUpStatCard}>
          <Users size={20} color={Colors.text} />
          <Text style={styles.followUpStatValue}>45</Text>
          <Text style={styles.followUpStatLabel}>Clientes activos</Text>
        </View>
      </View>

      <Text style={styles.subsectionTitle}>Clientes para Contactar</Text>
      {followUpClients.map(client => (
        <View key={client.id} style={styles.followUpCard}>
          <View style={styles.followUpAvatar}>
            <Text style={styles.followUpAvatarText}>{client.name.split(' ').map(n => n[0]).join('')}</Text>
          </View>
          <View style={styles.followUpContent}>
            <Text style={styles.followUpName}>{client.name}</Text>
            <Text style={styles.followUpService}>{client.service}</Text>
            <Text style={styles.followUpTime}>Última sesión: {client.lastSession}</Text>
            <Text style={styles.followUpNotes}>{client.notes}</Text>
          </View>
          <TouchableOpacity style={styles.followUpAction}>
            <MessageSquare size={20} color={Colors.text} />
          </TouchableOpacity>
        </View>
      ))}

      <TouchableOpacity style={styles.secondaryButton}>
        <Text style={styles.secondaryButtonText}>Ver Todos los Clientes</Text>
      </TouchableOpacity>
    </View>
  );

  const renderNotifications = () => (
    <View style={styles.sectionContainer}>
      <TouchableOpacity style={styles.backButton} onPress={() => setActiveSection('overview')}>
        <ChevronRight size={20} color={Colors.text} style={styles.rotatedIcon} />
        <Text style={styles.backButtonText}>Volver</Text>
      </TouchableOpacity>
      
      <Text style={styles.sectionTitle}>Notificaciones y Mensajes</Text>
      
      <View style={styles.notificationSettings}>
        <Text style={styles.subsectionTitle}>Configuración Rápida</Text>
        <View style={styles.notificationToggle}>
          <Text style={styles.notificationToggleText}>Push Notifications</Text>
          <View style={styles.toggleSwitch}>
            <View style={styles.toggleSwitchActive} />
          </View>
        </View>
        <View style={styles.notificationToggle}>
          <Text style={styles.notificationToggleText}>Email Notifications</Text>
          <View style={styles.toggleSwitch}>
            <View style={styles.toggleSwitchActive} />
          </View>
        </View>
      </View>

      <Text style={styles.subsectionTitle}>Notificaciones Recientes</Text>
      {notifications.map(notification => (
        <TouchableOpacity key={notification.id} style={[styles.notificationCard, notification.unread && styles.notificationUnread]}>
          <View style={[
            styles.notificationIcon,
            notification.type === 'booking' && styles.notificationIconBooking,
            notification.type === 'payment' && styles.notificationIconPayment,
            notification.type === 'reminder' && styles.notificationIconReminder,
            notification.type === 'review' && styles.notificationIconReview,
          ]}>
            {notification.type === 'booking' && <Calendar size={20} color={Colors.white} />}
            {notification.type === 'payment' && <DollarSign size={20} color={Colors.white} />}
            {notification.type === 'reminder' && <Clock size={20} color={Colors.white} />}
            {notification.type === 'review' && <Star size={20} color={Colors.white} />}
          </View>
          <View style={styles.notificationContent}>
            <View style={styles.notificationHeader}>
              <Text style={styles.notificationTitle}>{notification.title}</Text>
              {notification.unread && <View style={styles.unreadDot} />}
            </View>
            <Text style={styles.notificationMessage}>{notification.message}</Text>
            <Text style={styles.notificationTime}>{notification.time}</Text>
          </View>
        </TouchableOpacity>
      ))}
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
                <QrCode size={24} color={Colors.white} />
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
                  <Star size={20} color={Colors.textOnGold} />
                  <Text style={styles.statValue}>{stats.averageRating}</Text>
                  <Text style={styles.statLabel}>Calificación</Text>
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
                <QrCode size={24} color={Colors.white} />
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
          {activeSection === 'cart' && (
            <ScrollView style={styles.sectionScrollContainer} showsVerticalScrollIndicator={false}>
              {renderCart()}
            </ScrollView>
          )}
          {activeSection === 'followup' && (
            <ScrollView style={styles.sectionScrollContainer} showsVerticalScrollIndicator={false}>
              {renderFollowUp()}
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
    backgroundColor: Colors.white,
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
    backgroundColor: Colors.primary,
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textLight,
  },
  activeTabText: {
    color: Colors.white,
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
    backgroundColor: Colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
  },
  addButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.white,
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
    backgroundColor: Colors.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 25,
    gap: 8,
  },
  emptyButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.white,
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
    backgroundColor: Colors.primary,
    borderRadius: 12,
    padding: 16,
    marginVertical: 16,
    gap: 8,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.white,
  },
  secondaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginVertical: 16,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  secondaryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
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
  cartSummary: {
    backgroundColor: Colors.gold,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  cartSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cartSummaryLabel: {
    fontSize: 14,
    color: Colors.textOnGold,
  },
  cartSummaryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  cartSummaryTotal: {
    borderTopWidth: 1,
    borderTopColor: Colors.text + '20',
    paddingTop: 8,
    marginTop: 8,
    marginBottom: 0,
  },
  cartTotalLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  cartTotalValue: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
  cartItem: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  cartItemIcon: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: Colors.primary + '20',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  cartItemContent: {
    flex: 1,
  },
  cartItemTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  cartItemProvider: {
    fontSize: 14,
    color: Colors.textLight,
    marginTop: 2,
  },
  cartItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  cartItemQuantity: {
    fontSize: 14,
    color: Colors.textLight,
  },
  cartItemPrice: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  paymentMethods: {
    marginTop: 24,
  },
  paymentMethod: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  paymentMethodText: {
    flex: 1,
    fontSize: 16,
    color: Colors.text,
  },
  defaultBadge: {
    backgroundColor: Colors.primary + '20',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  defaultBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.text,
  },
  followUpStats: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 24,
  },
  followUpStatCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  followUpStatValue: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.text,
  },
  followUpStatLabel: {
    fontSize: 12,
    color: Colors.textLight,
  },
  followUpCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  followUpAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  followUpAvatarText: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.white,
  },
  followUpContent: {
    flex: 1,
  },
  followUpName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  followUpService: {
    fontSize: 14,
    color: Colors.text,
    marginTop: 2,
  },
  followUpTime: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 4,
  },
  followUpNotes: {
    fontSize: 14,
    color: Colors.text,
    marginTop: 8,
    fontStyle: 'italic',
  },
  followUpAction: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.primary + '20',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notificationSettings: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 24,
  },
  notificationToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  notificationToggleText: {
    fontSize: 16,
    color: Colors.text,
  },
  toggleSwitch: {
    width: 48,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.success,
    padding: 2,
  },
  toggleSwitchActive: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.white,
    marginLeft: 20,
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
    backgroundColor: Colors.primary,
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
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
});