import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Alert,
  Dimensions,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  MapPin,
  Star,
  MessageCircle,
  Phone,
  Mail,
  Calendar,
  Clock,
  Users,
  Heart,
  Share,
  Award,
  CheckCircle,
  Camera,
  User,
  Plus,
  Minus
} from '@/components/SmartIcons';
import { Colors } from '@/constants/colors';
import { formatPrice } from '@/constants/currency';
import { formatDateFullAR } from '@/utils/date';
import { TouchableScale } from '@/components/TouchableScale';
import { useCalendar } from '@/hooks/calendar-store';
import { useUser } from '@/hooks/user-store';

const { width: screenWidth } = Dimensions.get('window');

// Event cleanup - no more mockEvent here

export default function EventDetailScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams();
  const { events, cancelReservation, checkoutReservation, reservations, isLoading: eventsLoading } = useCalendar();
  const { currentUser } = useUser();

  const [event, setEvent] = useState<any>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [attendeeCount, setAttendeeCount] = useState(1);
  const [isRegistered, setIsRegistered] = useState(false);
  const [reservationId, setReservationId] = useState<string | null>(null);
  const [reservationStatus, setReservationStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPaying, setIsPaying] = useState(false);

  console.log('Event Detail: Received params:', params);

  useEffect(() => {
    loadEventData();
    // `events` llega async desde el backend: recargamos cuando cambia.
  }, [params.eventId, events]);

  // Si el usuario ya tiene una reserva activa para este evento, reflejarlo.
  useEffect(() => {
    const eventId = params.eventId as string;
    if (!eventId) return;
    const existing = reservations.find(
      (reservation) =>
        String(reservation.eventId) === String(eventId) &&
        reservation.status !== 'cancelled'
    );
    if (existing) {
      setIsRegistered(true);
      setReservationId(String(existing.id));
      setReservationStatus(existing.status);
    } else {
      setIsRegistered(false);
      setReservationId(null);
      setReservationStatus(null);
    }
  }, [reservations, params.eventId]);

  const loadEventData = () => {
    try {
      const eventId = params.eventId as string;
      const eventName = params.eventName as string;

      console.log('Event Detail: Loading event with ID:', eventId, 'Name:', eventName);

      // Find the real event from calendar store — always match by ID first (string comparison)
      const realEvent: any = events.find((e: any) => String(e.id) === String(eventId));

      if (realEvent) {
        console.log('Event Detail: ✅ Found real event:', realEvent.title, realEvent.id);

        // Find the provider/organizer from user store or use event data
        const organizer = {
          name: realEvent.provider?.name || 'Organizador',
          avatar: realEvent.provider?.avatar || '', // No fallback avatar
          rating: realEvent.provider?.rating || 0,
          reviewCount: realEvent.provider?.reviewCount || 0,
          location: realEvent.location || 'Ubicación'
        };

        // Transform real event to expected format
        const transformedEvent = {
          id: realEvent.id,
          title: realEvent.title,
          description: realEvent.description || 'Descripción del evento',
          organizer,
          date: realEvent.date,
          time: realEvent.startTime,
          endTime: realEvent.endTime,
          duration: 120, // Default duration in minutes
          location: realEvent.location || 'Por definir',
          meetingPoint: realEvent.meetingPoint || '',
          coordinates:
            Number.isFinite(Number(realEvent.latitude)) &&
            Number.isFinite(Number(realEvent.longitude))
              ? { latitude: Number(realEvent.latitude), longitude: Number(realEvent.longitude) }
              : undefined,
          price: realEvent.price || 0,
          originalPrice: realEvent.price || 0,
          currency: 'ARS',
          category: realEvent.category || 'Evento',
          tags: realEvent.tags || [],
          maxAttendees: realEvent.maxParticipants || 10,
          currentAttendees: realEvent.currentParticipants || 0,
          requirements: realEvent.requirements || [
            'No se requiere experiencia previa',
            'Ganas de participar',
          ],
          includes: realEvent.includes || [
            'Experiencia completa',
            'Material incluido si es necesario',
          ],
          agenda: realEvent.agenda || [
            { time: realEvent.startTime || '10:00', activity: 'Inicio del evento' },
            { time: realEvent.endTime || '12:00', activity: 'Cierre del evento' }
          ],
          // El backend guarda UNA foto en `image` (singular); la galería de
          // esta pantalla trabaja con un array. Antes se leía `realEvent.images`
          // (que no existe) y la foto nunca se mostraba.
          images: realEvent.image ? [realEvent.image] : []
        };

        setEvent(transformedEvent as any);
      } else {
        console.log('Event Detail: ⚠️ Event not found');
        // Keep using mock event as fallback
      }
    } catch (error) {
      console.error('Event Detail: Error loading event:', error);
    } finally {
      setLoading(false);
    }
  };

  /**
   * El pago de una reserva se formaliza con MercadoPago.
   * Solo se puede pedir el link cuando la reserva ya fue aprobada.
   */
  const handlePayReservation = async () => {
    if (!reservationId) return;
    setIsPaying(true);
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
      setIsPaying(false);
    }
  };

  const handleRSVP = async () => {
    if (!currentUser) {
      Alert.alert('Inicia sesión', 'Debes iniciar sesión para inscribirte a un evento.');
      router.push('/login');
      return;
    }

    // Ya hay una reserva: el botón depende del estado.
    if (isRegistered) {
      // Aprobada y esperando pago → el botón es "Completar pago".
      if (reservationStatus === 'approved') {
        await handlePayReservation();
        return;
      }

      const cancelTitle =
        reservationStatus === 'pending'
          ? 'Cancelar Solicitud'
          : 'Cancelar Inscripción';
      const cancelBody =
        reservationStatus === 'pending'
          ? 'Tu solicitud todavía está pendiente de aprobación. ¿Querés bajarte?'
          : '¿Estás seguro de que querés cancelar tu inscripción?';

      Alert.alert(cancelTitle, cancelBody, [
        { text: 'No', style: 'cancel' },
        {
          text: 'Sí, cancelar',
          style: 'destructive',
          onPress: async () => {
            try {
              if (reservationId) {
                await cancelReservation(reservationId);
              }
              setIsRegistered(false);
              setReservationId(null);
              setReservationStatus(null);
              Alert.alert('Cancelado', 'Tu inscripción ha sido cancelada.');
            } catch (error: any) {
              Alert.alert('Error', error?.message || 'No se pudo cancelar la inscripción.');
            }
          },
        },
      ]);
      return;
    }

    const totalPrice = event.price * attendeeCount;
    const spotsLabel = `${attendeeCount} ${attendeeCount === 1 ? 'persona' : 'personas'}`;
    const priceLabel =
      totalPrice === 0
        ? 'gratis'
        : `por ${formatPrice(totalPrice)}`;

    // Toda reserva nace pendiente: el organizador la aprueba y, si tiene
    // costo, después se formaliza el pago con MercadoPago.
    // La reserva se crea desde el checkout unificado.
    Alert.alert(
      'Confirmar Inscripción',
      `¿Inscribir ${spotsLabel} ${priceLabel}? Tu solicitud queda pendiente de aprobación del organizador.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Enviar solicitud',
          onPress: () => {
            router.push({
              pathname: '/checkout',
              params: {
                type: 'event',
                id: String(event.id),
                qty: String(attendeeCount),
              },
            });
          },
        },
      ]
    );
  };

  const handleContactOrganizer = () => {
    Alert.alert(
      'Contactar Organizador',
      `¿Deseas contactar con ${event.organizer.name}?`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Mensaje', onPress: () => router.push('/(tabs)/messages') },
        {
          text: 'Ver Perfil',
          onPress: () => router.push({
            pathname: '/user-profile',
            params: { userName: event.organizer.name }
          })
        }
      ]
    );
  };

  const handleShare = () => {
    Alert.alert(
      'Compartir Evento',
      `Compartir "${event.title}"`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Compartir', onPress: () => console.log('Sharing event...') }
      ]
    );
  };

  const handleFavorite = () => {
    setIsFavorite(!isFavorite);
    Alert.alert(
      'Favoritos',
      isFavorite ?
        'Evento eliminado de favoritos' :
        'Evento agregado a favoritos'
    );
  };

  const handleViewLocation = () => {
    const { coordinates } = event as any;
    const hasCoords =
      coordinates &&
      Number.isFinite(Number(coordinates.latitude)) &&
      Number.isFinite(Number(coordinates.longitude));

    const mapUrl = hasCoords
      ? `https://www.google.com/maps/search/?api=1&query=${coordinates.latitude},${coordinates.longitude}`
      : `https://maps.google.com/?q=${encodeURIComponent(event.location || '')}`;

    Alert.alert(
      'Ver Ubicación',
      event.location,
      [
        { text: 'Cerrar', style: 'cancel' },
        {
          text: 'Ver en Mapa',
          onPress: () => {
            Linking.openURL(mapUrl).catch(() =>
              Alert.alert('No se pudo abrir el mapa')
            );
          },
        },
      ]
    );
  };

  const incrementAttendees = () => {
    if (attendeeCount < (event.maxAttendees - event.currentAttendees)) {
      setAttendeeCount(attendeeCount + 1);
    }
  };

  const decrementAttendees = () => {
    if (attendeeCount > 1) {
      setAttendeeCount(attendeeCount - 1);
    }
  };

  const formatDate = (dateString: string) => {
    return formatDateFullAR(dateString);
  };

  if (loading || eventsLoading) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <Text style={{ color: Colors.textLight }}>Cargando evento...</Text>
      </View>
    );
  }

  // Si el evento no existe (o todavía no cargó el store) no intentamos leer
  // sus campos: antes esto crasheaba con "Cannot read properties of null".
  if (!event) {
    return (
      <View style={[styles.container, { justifyContent: 'center', alignItems: 'center', padding: 24 }]}>
        <Text style={{ color: Colors.text, fontSize: 18, fontWeight: '600', marginBottom: 8 }}>
          Evento no encontrado
        </Text>
        <Text style={{ color: Colors.textLight, textAlign: 'center', marginBottom: 20 }}>
          Puede que se haya cancelado o que el enlace esté vencido.
        </Text>
        <TouchableOpacity
          style={{
            // Gold: `Colors.primary` sobre la página = 1.18:1 (invisible).
            backgroundColor: Colors.gold,
            paddingHorizontal: 22,
            paddingVertical: 12,
            borderRadius: 10,
          }}
          onPress={() => router.back()}
        >
          <Text style={{ color: Colors.textOnGold, fontWeight: '600' }}>Volver</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const availableSpots = event.maxAttendees - event.currentAttendees;

  const images = event.images.length > 0 ? event.images : []; // No fallback images

  return (
    <ScrollView
      style={[styles.container, { paddingTop: insets.top }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableScale
          style={styles.headerButton}
          onPress={() => router.back()}
        >
          <ArrowLeft size={24} color={Colors.white} />
        </TouchableScale>

        <View style={styles.headerActions}>
          <TouchableScale
            style={styles.headerButton}
            onPress={handleFavorite}
          >
            <Heart size={24} color={Colors.white} fill={isFavorite} />
          </TouchableScale>

          <TouchableScale
            style={styles.headerButton}
            onPress={handleShare}
          >
            <Share size={24} color={Colors.white} />
          </TouchableScale>
        </View>
      </View>

      {/* Event Image */}
      <View style={styles.imageContainer}>
        <Image
          source={{ uri: event.images[selectedImageIndex] }}
          style={styles.mainImage}
        />

        <View style={styles.imageIndicators}>
          {event.images.map((_: string, index: number) => (
            <TouchableScale
              key={index}
              style={[
                styles.imageIndicator,
                selectedImageIndex === index && styles.imageIndicatorActive
              ]}
              onPress={() => setSelectedImageIndex(index)}
            >
              <View />
            </TouchableScale>
          ))}
        </View>
      </View>

      {/* Event Info */}
      <View style={styles.eventInfo}>
        {/* Title and Category */}
        <View style={styles.titleSection}>
          <Text style={styles.eventTitle}>{event.title}</Text>
          <View style={styles.categoryTag}>
            <Text style={styles.categoryText}>{event.category}</Text>
          </View>
        </View>

        {/* Date and Time */}
        <View style={styles.dateTimeSection}>
          <View style={styles.dateTimeItem}>
            <Calendar size={20} color={Colors.text} />
            <View style={styles.dateTimeInfo}>
              <Text style={styles.dateText}>{formatDate(event.date)}</Text>
              <Text style={styles.timeText}>{event.time} - {event.endTime}</Text>
            </View>
          </View>

          <View style={styles.dateTimeItem}>
            <Clock size={20} color={Colors.text} />
            <Text style={styles.durationText}>{event.duration} minutos</Text>
          </View>
        </View>

        {/* Location */}
        <TouchableScale
          style={styles.locationSection}
          onPress={handleViewLocation}
        >
          <MapPin size={20} color={Colors.text} />
          <View style={styles.locationTextWrap}>
            <Text style={styles.locationText}>{event.location}</Text>
            {(event as any).meetingPoint ? (
              <Text style={styles.meetingPointText}>
                Punto de encuentro: {(event as any).meetingPoint}
              </Text>
            ) : null}
          </View>
          <ArrowLeft size={16} color={Colors.textSecondary} style={{ transform: [{ rotate: '180deg' }] }} />
        </TouchableScale>

        {/* Organizer */}
        <TouchableScale
          style={styles.organizerSection}
          onPress={handleContactOrganizer}
        >
          <Image
            source={{ uri: event.organizer.avatar }}
            style={styles.organizerAvatar}
          />
          <View style={styles.organizerInfo}>
            <Text style={styles.organizerName}>{event.organizer.name}</Text>
            <View style={styles.organizerRating}>
              <Star size={16} color={Colors.gold} />
              <Text style={styles.ratingText}>{event.organizer.rating}</Text>
              <Text style={styles.reviewCount}>({event.organizer.reviewCount} reseñas)</Text>
            </View>
          </View>
          <ArrowLeft size={16} color={Colors.textSecondary} style={{ transform: [{ rotate: '180deg' }] }} />
        </TouchableScale>

        {/* Price and Attendance */}
        <View style={styles.priceAttendanceSection}>
          <View style={styles.priceSection}>
            <Text style={styles.currentPrice}>{formatPrice(event.price)}</Text>
            {event.originalPrice > event.price && (
              <Text style={styles.originalPrice}>{formatPrice(event.originalPrice)}</Text>
            )}
            <Text style={styles.priceLabel}>por persona</Text>
          </View>

          <View style={styles.attendanceSection}>
            <Users size={18} color={Colors.text} />
            <Text style={styles.attendanceText}>
              {event.currentAttendees}/{event.maxAttendees} inscritos
            </Text>
            <Text style={styles.spotsText}>
              ({availableSpots} {availableSpots === 1 ? 'lugar disponible' : 'lugares disponibles'})
            </Text>
          </View>
        </View>

        {/* Estado de la reserva del usuario */}
        {isRegistered && reservationStatus && (
          <View
            style={[
              styles.reservationBanner,
              {
                borderColor:
                  reservationStatus === 'confirmed'
                    ? Colors.success
                    : reservationStatus === 'approved'
                      ? Colors.accent
                      : Colors.warning,
              },
            ]}
            testID="reservation-status-banner"
          >
            <Text style={styles.reservationBannerTitle}>
              {reservationStatus === 'confirmed'
                ? 'Reserva confirmada'
                : reservationStatus === 'approved'
                  ? 'Reserva aprobada · falta el pago'
                  : reservationStatus === 'rejected'
                    ? 'Reserva rechazada'
                    : 'Solicitud pendiente de aprobación'}
            </Text>
            <Text style={styles.reservationBannerBody}>
              {reservationStatus === 'confirmed'
                ? 'Tu lugar está reservado. Te enviamos los detalles por email.'
                : reservationStatus === 'approved'
                  ? 'Completá el pago con MercadoPago para confirmar tu lugar.'
                  : reservationStatus === 'rejected'
                    ? 'El organizador no pudo confirmar tu reserva.'
                    : 'El organizador tiene que aprobar tu solicitud. Te avisamos por email.'}
            </Text>
          </View>
        )}

        {/* Attendee Selector */}
        {!isRegistered && (
          <View style={styles.attendeeSelector}>
            <View style={styles.attendeeSelectorRow}>
              <Text style={styles.attendeeLabel}>Número de personas:</Text>
              <View style={styles.attendeeControls}>
                <TouchableScale
                  style={[styles.attendeeButton, attendeeCount <= 1 && styles.attendeeButtonDisabled]}
                  onPress={decrementAttendees}
                  disabled={attendeeCount <= 1}
                >
                  <Minus size={16} color={attendeeCount <= 1 ? Colors.textSecondary : Colors.text} />
                </TouchableScale>

                <Text style={styles.attendeeCount}>{attendeeCount}</Text>

                <TouchableScale
                  style={[styles.attendeeButton, attendeeCount >= availableSpots && styles.attendeeButtonDisabled]}
                  onPress={incrementAttendees}
                  disabled={attendeeCount >= availableSpots}
                >
                  <Plus size={16} color={attendeeCount >= availableSpots ? Colors.textSecondary : Colors.text} />
                </TouchableScale>
              </View>
            </View>
            <Text style={styles.totalPrice}>Total: {formatPrice(event.price * attendeeCount)}</Text>
          </View>
        )}

        {/* Tags */}
        <View style={styles.tagsContainer}>
          {event.tags.map((tag: string, index: number) => (
            <View key={index} style={styles.tag}>
              <Text style={styles.tagText}>{tag}</Text>
            </View>
          ))}
        </View>

        {/* Description */}
        <View style={styles.descriptionSection}>
          <Text style={styles.sectionTitle}>Descripción</Text>
          <Text style={styles.descriptionText}>{event.description}</Text>
        </View>

        {/* What's Included */}
        <View style={styles.includesSection}>
          <Text style={styles.sectionTitle}>¿Qué incluye?</Text>
          {event.includes.map((item: string, index: number) => (
            <View key={index} style={styles.includeItem}>
              <CheckCircle size={16} color={Colors.successText} />
              <Text style={styles.includeText}>{item}</Text>
            </View>
          ))}
        </View>

        {/* Requirements */}
        <View style={styles.requirementsSection}>
          <Text style={styles.sectionTitle}>Requisitos</Text>
          {event.requirements.map((requirement: string, index: number) => (
            <View key={index} style={styles.requirementItem}>
              <CheckCircle size={16} color={Colors.text} />
              <Text style={styles.requirementText}>{requirement}</Text>
            </View>
          ))}
        </View>

        {/* Agenda */}
        <View style={styles.agendaSection}>
          <Text style={styles.sectionTitle}>Programa del día</Text>
          {event.agenda.map((item: { time: string; activity: string }, index: number) => (
            <View key={index} style={styles.agendaItem}>
              <Text style={styles.agendaTime}>{item.time}</Text>
              <Text style={styles.agendaActivity}>{item.activity}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Action Buttons */}
      <View style={styles.actionButtons}>
        <TouchableScale
          style={styles.contactButton}
          onPress={handleContactOrganizer}
        >
          <MessageCircle size={20} color={Colors.text} />
          <Text style={styles.contactButtonText}>Contactar</Text>
        </TouchableScale>

        <TouchableScale
          style={[
            styles.rsvpButton,
            isRegistered && reservationStatus !== 'approved' && styles.cancelButton,
            reservationStatus === 'approved' && styles.payButton,
          ]}
          onPress={handleRSVP}
          disabled={isPaying}
        >
          {isPaying ? (
            <ActivityIndicator size="small" color={Colors.textOnGold} />
          ) : (
            <User size={20} color={
              isRegistered && reservationStatus !== 'approved'
                ? Colors.white
                : Colors.textOnGold
            } />
          )}
          <Text style={[
            styles.rsvpButtonText,
            // Cancelar = fondo error (rojo): texto claro.
            isRegistered && reservationStatus !== 'approved' && styles.rsvpButtonTextOnColor,
            // Pagar = fondo coral: tinta (blanco sobre coral = 1.82:1).
            reservationStatus === 'approved' && styles.rsvpButtonTextOnInk,
          ]}>
            {isPaying
              ? 'Abriendo MercadoPago...'
              : reservationStatus === 'approved'
                ? 'Completar pago'
                : isRegistered
                  ? reservationStatus === 'pending'
                    ? 'Cancelar solicitud'
                    : 'Cancelar Inscripción'
                  : 'Inscribirse'}
          </Text>
        </TouchableScale>
      </View>

      <View style={styles.bottomPadding} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  headerButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    gap: 12,
  },
  imageContainer: {
    position: 'relative',
  },
  mainImage: {
    width: screenWidth,
    height: 250,
    backgroundColor: Colors.surfaceStrong,
  },
  imageIndicators: {
    position: 'absolute',
    bottom: 16,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  imageIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.5)',
  },
  imageIndicatorActive: {
    // Dot blanco sobre la foto: el activo tiene que destacar del inactivo.
    backgroundColor: Colors.white,
  },
  eventInfo: {
    backgroundColor: Colors.surface,
    padding: 20,
    marginTop: 8,
  },
  titleSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  eventTitle: {
    flex: 1,
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.text,
    marginRight: 12,
  },
  categoryTag: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  categoryText: {
    fontSize: 12,
    color: Colors.white,
    fontWeight: '600',
  },
  dateTimeSection: {
    marginBottom: 16,
    gap: 12,
  },
  dateTimeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dateTimeInfo: {
    flex: 1,
  },
  dateText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    textTransform: 'capitalize',
  },
  timeText: {
    fontSize: 14,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  durationText: {
    fontSize: 14,
    color: Colors.text,
  },
  locationSection: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
    marginBottom: 16,
    gap: 12,
  },
  locationText: {
    fontSize: 14,
    color: Colors.text,
  },
  locationTextWrap: {
    flex: 1,
    gap: 4,
  },
  meetingPointText: {
    fontSize: 13,
    color: Colors.textSecondary,
    fontStyle: 'italic',
  },
  organizerSection: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
    marginBottom: 16,
  },
  organizerAvatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    marginRight: 12,
  },
  organizerInfo: {
    flex: 1,
  },
  organizerName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  organizerRating: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingText: {
    fontSize: 14,
    color: Colors.text,
    fontWeight: '500',
  },
  reviewCount: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  priceAttendanceSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: Colors.border,
  },
  priceSection: {
    alignItems: 'flex-start',
  },
  currentPrice: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.gold,
  },
  originalPrice: {
    fontSize: 16,
    color: Colors.textSecondary,
    textDecorationLine: 'line-through',
  },
  priceLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  attendanceSection: {
    alignItems: 'flex-end',
  },
  attendanceText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    marginTop: 4,
  },
  spotsText: {
    fontSize: 12,
    color: Colors.success,
    marginTop: 2,
  },
  attendeeSelector: {
    marginBottom: 20,
    padding: 16,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
  },
  attendeeSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  attendeeLabel: {
    fontSize: 16,
    color: Colors.text,
    fontWeight: '500',
  },
  attendeeControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  attendeeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.panel,
    justifyContent: 'center',
    alignItems: 'center',
  },
  attendeeButtonDisabled: {
    backgroundColor: Colors.background,
  },
  attendeeCount: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.text,
    minWidth: 24,
    textAlign: 'center',
  },
  totalPrice: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.gold,
    textAlign: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.border + '30',
  },
  tagsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 20,
    gap: 8,
  },
  tag: {
    backgroundColor: Colors.accentLight,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  tagText: {
    fontSize: 12,
    color: Colors.text,
    fontWeight: '500',
  },
  descriptionSection: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: Colors.text,
    marginBottom: 12,
  },
  descriptionText: {
    fontSize: 16,
    color: Colors.textSecondary,
    lineHeight: 24,
  },
  includesSection: {
    marginBottom: 20,
  },
  includeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  includeText: {
    fontSize: 16,
    color: Colors.text,
  },
  requirementsSection: {
    marginBottom: 20,
  },
  requirementItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  requirementText: {
    fontSize: 16,
    color: Colors.text,
  },
  agendaSection: {
    marginBottom: 20,
  },
  agendaItem: {
    flexDirection: 'row',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  agendaTime: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.clay,
    width: 60,
  },
  agendaActivity: {
    flex: 1,
    fontSize: 14,
    color: Colors.text,
  },
  actionButtons: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    backgroundColor: Colors.panel,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  contactButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    // Vidrio: el fondo era `Colors.panel`, el MISMO color que la barra de
    // acciones => el botón no se distinguía (1:1).
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
    gap: 8,
  },
  contactButtonText: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  rsvpButton: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    // Gold: el fondo de la barra es `Colors.panel` y el botón era
    // `Colors.primary` (mismo color) => el botón principal no se veía.
    backgroundColor: Colors.gold,
    gap: 8,
  },
  cancelButton: {
    backgroundColor: Colors.error,
  },
  payButton: {
    backgroundColor: Colors.accent,
  },
  reservationBanner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
    backgroundColor: Colors.surfaceStrong,
  },
  reservationBannerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 4,
  },
  reservationBannerBody: {
    fontSize: 14,
    color: Colors.textSecondary,
    lineHeight: 20,
  },
  rsvpButtonText: {
    // Tinta sobre el botón gold (estado por defecto).
    color: Colors.textOnGold,
    fontSize: 16,
    fontWeight: '600',
  },
  rsvpButtonTextOnColor: {
    // Estado cancelar = fondo error (rojo): texto claro (6.6:1).
    color: Colors.white,
  },
  rsvpButtonTextOnInk: {
    // Estado pagar = fondo coral (`accent`): tinta (blanco sobre coral
    // = 1.82:1, ilegible; tinta = 8:1).
    color: Colors.textOnGold,
  },
  bottomPadding: {
    height: 40,
  },
});