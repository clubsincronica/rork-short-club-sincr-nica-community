import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, RefreshControl } from 'react-native';
import { TouchableScale } from '@/components/TouchableScale';
import { AccessibleText, Heading } from '@/components/AccessibleText';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Edit3,
  Plus,
  ArrowLeft,
  Sparkles,
  Calendar,
  DollarSign,
  Users,
  Clock,
  Building,
  Layers,
  ChevronRight
} from '@/components/SmartIcons';
import { useUser } from '@/hooks/user-store';
import { useCalendar } from '@/hooks/calendar-store';
import { useServices } from '@/hooks/services-store';
import { useProducts } from '@/hooks/products-store';
import { useLodging } from '@/hooks/lodging-store';
import { Colors, Gradients } from '@/constants/colors';
import { formatDateAR } from '@/utils/date';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { ConstellationBackground } from '@/components/ConstellationBackground';
import { ProfilePriorityBoard } from '@/components/ProfilePriorityBoard';
import { PriorityItemManager } from '@/components/PriorityItemManager';
import { ProfilePriorityItem, ServiceCategory } from '@/types/user';
import { HostAttendanceDashboard } from '@/components/HostAttendanceDashboard';
import { EventOrganizerDashboard } from '@/components/EventOrganizerDashboard';

export default function MiTableroScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // DNR: `useUser()` NO expone `addPriorityItem`/`updatePriorityItem`/
  // `removePriorityItem` (el `priorityBoard` local ya no existe: el tablero
  // se arma desde la API). Llamar esas funciones reventaba con
  // "X is not a function" DESPUÉS de que el DELETE ya se había hecho.
  const { currentUser } = useUser();
  const { events, addEvent, updateEvent, deleteEvent, refreshEvents: refetchEvents } = useCalendar();
  const { services, updateService, deleteService, refetch: refetchServices } = useServices();
  const { products, getUserProducts, updateProduct, deleteProduct } = useProducts();
  const { lodgings, fetchLodgings, updateLodging, deleteLodging } = useLodging();

  const [isEditMode, setIsEditMode] = useState(false);
  const [isPriorityItemModalVisible, setIsPriorityItemModalVisible] = useState(false);
  const [editingPriorityItem, setEditingPriorityItem] = useState<ProfilePriorityItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showAttendanceDashboard, setShowAttendanceDashboard] = useState(false);
  const [showOrganizerDashboard, setShowOrganizerDashboard] = useState(false);

  // Pull-to-refresh handler
  // (`refetchEvents`/`refetchServices` ya vienen de los hooks de arriba:
  //  `useCalendar` expone `refreshEvents`, no `refetch`.)
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // Refresh all data sources
      await Promise.all([
        fetchLodgings(),
        refetchEvents(),
        refetchServices(),
      ]);
    } catch (error) {
      console.error('Error refreshing Mi Tablero:', error);
    } finally {
      setRefreshing(false);
    }
  }, [fetchLodgings, refetchEvents, refetchServices]);

  // Nota: la limpieza de "event items" del priorityBoard local se eliminó
  // porque ese tablero local ya no existe (`User.priorityBoard` no está en el
  // tipo y `removePriorityItem` no está en `useUser()`). Los eventos del
  // tablero se leen de la API y se gestionan desde `Mi Calendario`.

  // Fetch lodgings on mount
  useEffect(() => {
    fetchLodgings();
  }, [fetchLodgings]);  // Create comprehensive offerings from all sources - fully guarded for production stability
  // Create comprehensive offerings from all sources - fully guarded for production stability
  const userOfferings = useMemo(() => {
    if (!currentUser) return [];

    const offerings: ProfilePriorityItem[] = [];

    // 1. Add services from real services store
    const realUserServices = (services || []).filter(service => 
      service && String(service.providerId) === String(currentUser.id)
    );

    realUserServices.forEach(service => {
      offerings.push({
        id: service.id,
        type: 'service',
        title: service.title || 'Servicio sin título',
        description: service.description || '',
        price: service.price || 0,
        image: service.images?.[0],
        priority: 1,
        isActive: service.isActive !== false,
        createdAt: service.createdAt || new Date().toISOString(),
        updatedAt: service.updatedAt || new Date().toISOString(),
        tags: service.tags || [],
        metadata: {
          duration: service.duration,
          category: service.category,
          isOnline: service.isOnline,
          location: service.location,
          date: service.startDate
        }
      });
    });

    // 1.5 Add lodging from lodging store
    const userSafeLodgings = (lodgings || []).filter(lodging => 
      lodging && String(lodging.hostId) === String(currentUser.id)
    );
    
    userSafeLodgings.forEach(lodging => {
      offerings.push({
        id: lodging.id,
        type: 'lodging' as any,
        title: lodging.title || 'Alojamiento sin título',
        description: lodging.description || '',
        price: lodging.pricePerNight || 0,
        image: lodging.images?.[0],
        priority: 1,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        tags: lodging.amenities || [],
        metadata: {
          location: lodging.location,
          maxGuests: lodging.maxGuests,
          type: lodging.type
        }
      });
    });

    // 2. Add user events from calendar
    const userSafeEvents = (events || []).filter((event: any) => 
      event && (String(event.providerId) === String(currentUser.id) || (event.provider && String(event.provider.id) === String(currentUser.id)))
    );

    // 2.b. AGRUPAR SERIES RECURRENTES (2026-12-04).
    //
    // La recurrencia se MATERIALIZA en el backend: una fila de `events` por
    // fecha. Si se listaran todas, el tablero mostraría N cards idénticas por
    // cada serie. Se agrupa por la raíz de la serie:
    //   · `parentEventId` vacío/null => es la RAÍZ.
    //   · `parentEventId` con valor  => es una ocurrencia hija.
    // y se muestra UNA sola card por serie (la raíz), con la cantidad de
    // fechas. Editar o borrar la card afecta a toda la serie (el backend
    // actualiza/borra la serie completa).
    const eventSeries = new Map<string, { root: any; occurrences: any[] }>();
    userSafeEvents.forEach((event: any) => {
      const rootId = String(event?.parentEventId ?? event?.id ?? '');
      if (!rootId) return;
      const entry = eventSeries.get(rootId);
      if (entry) {
        entry.occurrences.push(event);
      } else {
        eventSeries.set(rootId, { root: event, occurrences: [event] });
      }
    });

    eventSeries.forEach(({ root, occurrences }) => {
      const isRecurring = Boolean(root?.isRecurring) && occurrences.length > 1;
      offerings.push({
        id: `event-${root.id}`,
        type: 'event',
        title: root.title || 'Evento sin título',
        description: root.description || '',
        price: root.price || 0,
        image: root.image,
        priority: 1,
        isActive: true,
        createdAt: root.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        tags: root.tags || [],
        metadata: {
          date: root.date,
          startTime: root.startTime,
          endTime: root.endTime,
          location: root.location,
          // Serie recurrente: cuántas fechas tiene y cuál es la primera.
          isRecurring,
          occurrenceCount: occurrences.length,
          firstDate: occurrences
            .map((o: any) => o?.date)
            .filter(Boolean)
            .sort()[0],
          lastDate: occurrences
            .map((o: any) => o?.date)
            .filter(Boolean)
            .sort()
            .slice(-1)[0],
        }
      });
    });

    // 3. Add user products from products store
    const realUserProducts = typeof getUserProducts === 'function' ? getUserProducts(String(currentUser.id)) : [];

    (realUserProducts || []).forEach(product => {
      offerings.push({
        id: product.id,
        type: 'product',
        title: product.title || 'Producto sin título',
        description: product.description || '',
        price: product.price || 0,
        image: product.images?.[0],
        priority: 1,
        isActive: product.inStock !== false,
        createdAt: product.createdAt,
        updatedAt: product.updatedAt,
        tags: product.tags || [],
        metadata: {
          category: product.category,
          createdAt: product.createdAt
        }
      });
    });

    // Final safety filtering to ensure total data integrity
    return offerings.filter(offering => {
        if (!offering || !offering.id) return false;
        // Basic owner check was already done in filters above, this is for extra redundancy
        return true;
    });
  }, [currentUser, services, events, lodgings, products, getUserProducts]);

  // Check if user has hosted events to show attendance dashboard
  // DNR: comparar SIEMPRE como string. `event.providerId` viene como number
  // de la API y `currentUser.id` es string -> con `===` nunca coincidía y el
  // panel de anfitrión no aparecía nunca.
  const hasHostedEvents = useMemo(() => {
    if (!currentUser) return false;
    return events.some(
      (event: any) => String(event.providerId ?? '') === String(currentUser.id ?? '')
    );
  }, [events, currentUser]);

  // Priority Item Handlers
  const handleAddAction = () => {
    // Route to the new unified creation flow
    router.push('/create-action');
  };

  const handleEditPriorityItem = (item: ProfilePriorityItem) => {
    console.log('Mi Tablero: Editing priority item:', item.id, item.title);
    console.log('Mi Tablero: Item type:', item.type);

    // Navega al flow unificado de creación/edición. El id va como STRING:
    // para servicios y productos la API lo devuelve como número, y
    // `create-action` lo busca con `String(id)` para no perderlo (DNR 3).
    router.push({
      pathname: '/create-action',
      params: {
        itemId: String(item.id),
        itemType: item.type
      }
    });
  };

  const handleDeletePriorityItem = async (item: ProfilePriorityItem) => {
    const itemId = item.id;
    // DNR: el id de un servicio/producto viene como NÚMERO de la API; llamar
    // `.startsWith` sobre él reventaba con "t.startsWith is not a function".
    const rawId = String(item.id).startsWith('event-')
      ? String(item.id).replace('event-', '')
      : String(item.id);
    // `ProfilePriorityItem['type']` no declara 'lodging' (aunque en runtime el
    // tablero sí arma offerings de tipo alojamiento) -> comparar como string.
    const tipo = String(item.type);
    const nombre = item.title;

    const borrar = async () => {
      try {
        // Los elementos del tablero provienen de la API (servicios, productos,
        // eventos, alojamientos). No hay un tablero local que limpiar: cada
        // store ya invalida/refresca su lista tras el DELETE.
        if (tipo === 'service') {
          await deleteService(rawId);
        } else if (tipo === 'product') {
          await deleteProduct(rawId);
        } else if (tipo === 'lodging') {
          await deleteLodging(rawId);
        } else if (tipo === 'event') {
          await deleteEvent(rawId);
        }

        // Refresco explícito de las listas que alimentan el tablero.
        // `useServices` expone `refetch`; `useCalendar` expone `refreshEvents`.
        await Promise.all([
          refetchServices(),
          refetchEvents(),
          fetchLodgings(),
        ]);

        Alert.alert('Éxito', `"${nombre}" se eliminó de tu tablero.`);
      } catch (error: any) {
        console.error('Mi Tablero: Error al eliminar', tipo, rawId, error);
        Alert.alert(
          'No se pudo eliminar',
          error?.message || 'Intentá de nuevo en un momento.'
        );
      }
    };

    Alert.alert(
      'Eliminar Elemento',
      `¿Estás seguro de que querés eliminar "${nombre}"? Esta acción no se puede deshacer.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: () => { void borrar(); } },
      ]
    );
  };

  const handleSavePriorityItem = async (itemData: any) => {
    try {
      if (editingPriorityItem) {
        // El id viene de la API (número) aunque el tipo diga `string`:
        // comparar o llamar `.startsWith` sobre él reventaba.
        const editingId = String(editingPriorityItem.id);

        // Check if this is an event that needs to be updated in calendar
        if (editingId.startsWith('event-')) {
          // Extract the actual event ID
          const eventId = editingId.replace('event-', '');

          // Update the calendar event
          await updateEvent(eventId, {
            title: itemData.title,
            description: itemData.description,
            location: itemData.location,
            maxParticipants: parseInt(itemData.maxParticipants) || 10,
            price: itemData.price || 0
          });

          console.log('Mi Tablero: Updated calendar event:', eventId);
        }
        // Check if this is a service that needs to be updated in services store
        else if (editingPriorityItem.type === 'service') {
          // For services, use the direct ID (no prefix needed)
          const serviceId = editingId;

          console.log('Mi Tablero: Attempting to update service:', serviceId, 'with data:', itemData);

          // Update the service including scheduling data
          await updateService(serviceId, {
            title: itemData.title,
            description: itemData.description,
            location: itemData.location,
            duration: itemData.duration,
            price: itemData.price || 0,
            isActive: itemData.isActive,
            // Include scheduling fields
            isScheduled: itemData.isScheduled,
            startDate: itemData.startDate,
            endDate: itemData.endDate,
            schedule: itemData.schedule
          });

          console.log('Mi Tablero: Successfully updated service:', serviceId);
        }
        // Check if this is a product that needs to be updated in products store
        else if (editingPriorityItem.type === 'product') {
          // For products, use the direct ID (no prefix needed)
          const productId = editingId;

          console.log('Mi Tablero: Attempting to update product:', productId, 'with data:', itemData);

          // Update the product
          await updateProduct(productId, {
            title: itemData.title,
            description: itemData.description,
            price: itemData.price || 0
          });

          console.log('Mi Tablero: Successfully updated product:', productId);
        }

        // El tablero se arma desde la API: cada store ya invalida/refresca su
        // lista tras el PUT, así que no hay un "priority store" que actualizar.
        Alert.alert('Éxito', 'Elemento actualizado en tu tablero');
      } else {
        // Add new item: se crea en la API (el tablero no guarda items locales).
        // Si es un evento, también se agenda en el calendario.
        if (itemData.type === 'event' && itemData.eventDate && currentUser) {
          // Map category to calendar categories
          // (2026-12-04: tipado como `ServiceCategory` para que el objeto
          // que se pasa a `addEvent` sea válido.)
          const categoryMap: Record<string, ServiceCategory> = {
            'Talleres': 'yoga',
            'Ceremonias': 'spiritual-guidance',
            'Retiros': 'meditation',
            'Clases Grupales': 'yoga',
            'Conferencias': 'coaching'
          };

          const calendarEvent = {
            providerId: currentUser.id,
            title: itemData.title,
            description: itemData.description,
            category: categoryMap[itemData.category] || 'meditation',
            date: itemData.eventDate,
            startTime: itemData.eventTime || '10:00',
            endTime: calculateEndTime(itemData.eventTime || '10:00', parseInt(itemData.duration) || 60),
            location: itemData.location || 'Por definir',
            isOnline: false,
            maxParticipants: parseInt(itemData.maxParticipants) || 10,
            price: itemData.price || 0,
            tags: itemData.tags || []
          };

          console.log('Mi Tablero: Adding event to calendar:', calendarEvent);
          await addEvent(calendarEvent);
        }

        Alert.alert('Éxito', 'Elemento añadido a tu tablero');
      }
      setIsPriorityItemModalVisible(false);
    } catch (error) {
      console.error('Error saving priority item:', error);
      Alert.alert('Error', 'No se pudo guardar el elemento');
    }
  };

  // Helper function to calculate end time
  const calculateEndTime = (startTime: string, durationMinutes: number) => {
    const [hours, minutes] = startTime.split(':').map(Number);
    const startDate = new Date();
    startDate.setHours(hours, minutes, 0, 0);

    const endDate = new Date(startDate.getTime() + durationMinutes * 60000);
    return `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`;
  };

  const handleItemPress = (item: ProfilePriorityItem) => {
    // Show item details and options
    const itemType = item.type === 'service' ? 'servicio' :
      item.type === 'event' ? 'evento' : 'producto';

    Alert.alert(
      item.title,
      `${item.description}\n\nPrecio: ${item.price}\n\n¿Qué quieres hacer con este ${itemType}?`,
      [
        { text: 'Ver Detalles', onPress: () => showItemDetails(item) },
        { text: 'Editar', onPress: () => handleEditPriorityItem(item) },
        { text: 'Compartir', onPress: () => shareItem(item) },
        { text: 'Cancelar', style: 'cancel' },
      ]
    );
  };

  const showItemDetails = (item: ProfilePriorityItem) => {
    let details = `📝 ${item.description}\n\n💰 Precio: ${item.price}`;

    // Type-safe metadata access
    const metadata = (item as any).metadata;
    if (metadata) {
      if (metadata.duration) {
        details += `\n⏱️ Duración: ${metadata.duration} min`;
      }
      if (metadata.location) {
        details += `\n📍 Ubicación: ${metadata.location}`;
      }
      if (metadata.date && metadata.startTime) {
        details += `\n📅 Fecha: ${formatDateAR(metadata.date)} a las ${metadata.startTime}`;
      }
      if (metadata.isRecurring && metadata.occurrenceCount) {
        details += `\n🔁 Recurrente: ${metadata.occurrenceCount} fechas`;
        if (metadata.firstDate && metadata.lastDate) {
          details += `\n🗓️ ${formatDateAR(metadata.firstDate)} → ${formatDateAR(metadata.lastDate)}`;
        }
      }
      if (metadata.maxParticipants) {
        details += `\n👥 Max participantes: ${metadata.maxParticipants}`;
        if (metadata.currentParticipants !== undefined) {
          details += ` (${metadata.currentParticipants} inscritos)`;
        }
      }
    }

    Alert.alert(`Detalles: ${item.title}`, details, [{ text: 'Cerrar' }]);
  };

  const shareItem = (item: ProfilePriorityItem) => {
    const shareText = `¡Echa un vistazo a mi ${item.type}!\n\n${item.title}\n${item.description}\n\nPrecio: ${item.price}`;
    Alert.alert(
      'Compartir',
      shareText + '\n\n(En una app real, esto abriría las opciones de compartir del sistema)',
      [{ text: 'Entendido' }]
    );
  };

  if (!currentUser) {
    return (
      <ConstellationBackground intensity="light">
        <View style={styles.container}>
          <View style={styles.loginPrompt}>
            <Text style={styles.loginTitle}>Inicia sesión para ver tu tablero</Text>
            <TouchableScale
              style={styles.primaryButton}
              onPress={() => router.back()}
            >
              <Text style={styles.primaryButtonText}>Volver</Text>
            </TouchableScale>
          </View>
        </View>
      </ConstellationBackground>
    );
  }

  return (
    <ConstellationBackground intensity="light">
      <ScrollView
        style={[styles.container, { paddingTop: insets.top }]}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {/* Header Card */}
        <View style={[styles.headerCard, { marginTop: 24 }]}>
          {/* Title Section */}
          <View style={styles.headerTitleSection}>
            <View style={styles.headerTitleRow}>
              <Text style={styles.headerTitle}>Mi Tablero</Text>
            </View>
            <Text style={styles.headerSubtitle}>
              Publica tus servicios, eventos y productos
            </Text>
          </View>
          {/* Navigation Row - moved below subtitle */}
          <View style={[styles.headerTopRow, { marginTop: 8 }]}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.back()}
            >
              <ArrowLeft size={22} color={Colors.text} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.editModeButton, isEditMode && styles.editModeButtonActive]}
              onPress={() => {
                setIsEditMode(!isEditMode);
              }}
            >
              <Edit3 size={18} color={isEditMode ? Colors.goldDark : Colors.textLight} />
              <Text style={[styles.editModeText, isEditMode && styles.editModeTextActive]}>
                {isEditMode ? '✅ EDITANDO' : '✏️ Editar'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Main Add New Button - Always visible but changes behavior */}
        <TouchableScale
          style={styles.addNewButton}
          onPress={handleAddAction}
        >
          <View style={styles.addNewContent}>
            <View style={styles.addNewIconContainer}>
              <Plus size={24} color={Colors.gold} />
            </View>
            <View style={styles.addNewTextContainer}>
              <Text style={styles.addNewText}>
                {isEditMode ? 'Añadir Elemento' : 'Crear Servicio o Evento'}
              </Text>
              <Text style={styles.addNewSubtext}>
                {isEditMode ? 'Servicios, eventos o productos' : 'Comparte tu talento con la comunidad'}
              </Text>
            </View>
          </View>
        </TouchableScale>

        {/* Mis Espacios Co-Work Banner */}
        <TouchableScale
          style={styles.coworkBanner}
          onPress={() => router.push('/mis-espacios')}
        >
          <View style={styles.coworkBannerLeft}>
            <View style={styles.coworkIconBox}>
              <Building size={22} color='#fff' />
            </View>
            <View style={styles.coworkTextBox}>
              <Text style={styles.coworkBannerTitle}>Mis Espacios · Co-Work</Text>
              <Text style={styles.coworkBannerSub}>Arrienda partes de tu espacio por hora, día o mes</Text>
            </View>
          </View>
          <ChevronRight size={20} color='rgba(255,255,255,0.8)' />
        </TouchableScale>

        {/* Interactive Priority Board */}
        <View style={styles.boardSection}>
          <View style={styles.boardHeader}>
            <Text style={styles.boardTitle}>
              Mi Tablero ({userOfferings.length} elementos)
            </Text>
            <Text style={styles.boardSubtitle}>
              {isEditMode ? 'Toca un elemento para editarlo' : 'Toca un elemento para ver más opciones'}
            </Text>
          </View>

          <ProfilePriorityBoard
            items={userOfferings}
            customization={{
              theme: 'colorful',
              showBio: false,
              showSpecialties: false,
              showInterests: false,
              showRating: false,
              showLocation: false,
              showPriorityBoard: true,
              priorityBoardTitle: 'Mi Tablero',
              maxPriorityItems: 20
            }}
            isEditing={isEditMode}
            isOwnProfile={true}
            onEditItem={handleEditPriorityItem}
            onDeleteItem={handleDeletePriorityItem}
            onItemPress={handleItemPress}
          />
        </View>

        {/* Profile Preview - Only show when not in edit mode */}
        {!isEditMode && (
          <View style={styles.profilePreviewSection}>
            <TouchableScale
              style={styles.profilePreviewCard}
              onPress={() => {
                router.push({
                  pathname: '/user-profile',
                  params: {
                    userId: currentUser.id,
                    userName: currentUser.name,
                    userEmail: currentUser.email,
                    userAvatar: currentUser.avatar || '',
                    userBio: currentUser.bio || '',
                    userLocation: currentUser.location || '',
                    userSpecialties: JSON.stringify(currentUser.specialties || []),
                    userRating: currentUser.rating?.toString() || '0',
                    isOwnProfile: 'true',
                    userReviewCount: currentUser.reviewCount?.toString() || '0'
                  }
                });
              }}
            >
              <Users size={24} color={Colors.text} />
              <View style={styles.profilePreviewTextContainer}>
                <Text style={styles.profilePreviewText}>Vista Previa del Perfil</Text>
                <Text style={styles.profilePreviewSubtext}>Ver cómo otros ven tu perfil público</Text>
              </View>
            </TouchableScale>
          </View>
        )}
      </ScrollView>

      {/* Priority Item Modal */}
      <PriorityItemManager
        visible={isPriorityItemModalVisible}
        item={editingPriorityItem}
        onClose={() => setIsPriorityItemModalVisible(false)}
        onSave={handleSavePriorityItem}
      />

      {/* Host Attendance Dashboard */}
      <HostAttendanceDashboard
        visible={showAttendanceDashboard}
        onClose={() => setShowAttendanceDashboard(false)}
      />

      {/* Event Organizer Dashboard */}
      <EventOrganizerDashboard
        isVisible={showOrganizerDashboard}
        onClose={() => setShowOrganizerDashboard(false)}
        userId={currentUser?.id?.toString() || 'unknown'}
        onEventCreate={(event) => {
          // Handle event creation
          // (2026-12-04: el `Event` del dashboard tiene otra forma
          // (`time`, `capacity`, `attendees`...). Se traduce al shape de
          // `CalendarEvent`; antes se pasaba el objeto crudo y el store
          // mandaba campos que el backend no entiende.)
          addEvent({
            providerId: currentUser.id,
            title: event.title,
            description: event.description,
            date: event.date,
            startTime: event.time,
            endTime: event.time,
            location: event.location,
            category: event.category as ServiceCategory,
            maxParticipants: event.capacity,
            currentParticipants: event.attendeeCount ?? 0,
            price: event.price ?? 0,
            tags: event.tags ?? [],
          } as any);
          console.log('Event created:', event);
        }}
        onEventUpdate={(event) => {
          // Handle event updates
          console.log('Event updated:', event);
        }}
      />
    </ConstellationBackground>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 120, // Increased bottom padding
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    marginBottom: 20,
  },
  backButton: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border + '40',
  },

  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: Colors.text,
    marginLeft: 12,
  },
  headerSubtitle: {
    fontSize: 15,
    color: Colors.textLight,
    marginTop: 4,
    lineHeight: 20,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  editModeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
    // surfaceStrong: `Colors.background` sobre el headerCard (panel) era
    // 1.18:1 y el borde `border+40` casi no se veía.
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  editModeButtonActive: {
    // Estado activo = gold (antes `panel` = mismo color que el headerCard).
    backgroundColor: Colors.gold,
    borderWidth: 1,
    borderColor: Colors.goldDark + '60',
  },
  editModeText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textLight,
    marginLeft: 6,
  },
  editModeTextActive: {
    color: Colors.textOnGold,
    fontWeight: '700',
  },
  infoSection: {
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  infoCard: {
    borderRadius: 16,
    marginBottom: 12,
  },
  infoCardGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
  },
  infoIconContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.surfaceStrong,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  infoContent: {
    flex: 1,
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  infoDescription: {
    fontSize: 13,
    color: Colors.textLight,
    lineHeight: 18,
  },
  infoAction: {
    fontSize: 12,
    color: Colors.primary,
    fontWeight: '600',
    marginTop: 4,
  },
  // Co-Work Modality Banner
  coworkBanner: {
    marginHorizontal: 20,
    marginBottom: 16,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 18,
    // `#2c6d85` con texto claro daba 3.66:1 (no llegaba a WCAG AA).
    // `#1d3e4b` (deep) sube el contraste a >7:1 manteniendo el tono cielo.
    backgroundColor: Colors.deep,
    shadowColor: Colors.deep,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
  },
  coworkBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  coworkIconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  coworkTextBox: {
    flex: 1,
  },
  coworkBannerTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#fff',
    marginBottom: 2,
  },
  coworkBannerSub: {
    fontSize: 12,
    // Sobre `#2c6d85` el blanco puro queda en 4.36:1 (no llega al 4.5
    // de WCAG AA). `textLight` sube el contraste sin perder la jerarquía.
    color: Colors.textLight,
  },
  addNewButton: {
    marginHorizontal: 20,
    marginBottom: 32, // Increased bottom margin for better spacing
    marginTop: 8, // Add top margin
    backgroundColor: Colors.panel,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: Colors.primary + '30',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 6,
  },
  addNewContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 20,
    paddingHorizontal: 20,
  },
  addNewIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.primary + '80',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  addNewTextContainer: {
    flex: 1,
  },
  addNewText: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.clay,
    marginBottom: 4,
  },
  addNewSubtext: {
    fontSize: 13,
    color: Colors.textSecondary,
  },
  boardSection: {
    paddingHorizontal: 20,
    marginBottom: 40, // Increased spacing
    paddingVertical: 8, // Add vertical padding
  },
  boardHeader: {
    marginBottom: 16,
  },
  boardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  boardSubtitle: {
    fontSize: 14,
    color: Colors.textLight,
  },
  statsSection: {
    paddingHorizontal: 20,
    marginBottom: 32,
  },
  statsTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 16,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
  },
  statCard: {
    width: '22%',
    backgroundColor: Colors.surface,
    borderRadius: 8,
    padding: 8,
    alignItems: 'center',
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  statNumber: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
    marginTop: 2,
    marginBottom: 1,
  },
  statLabel: {
    fontSize: 9,
    color: Colors.textLight,
    textAlign: 'center',
    marginBottom: 2,
  },
  statIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  statDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
  },
  statPercentage: {
    fontSize: 10,
    fontWeight: '600',
    color: Colors.textLight,
  },
  quickActionsContainer: {
    marginTop: 24,
  },
  quickActionsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 16,
  },
  quickActionsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
  },
  quickActionCard: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  quickActionText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text,
    marginTop: 8,
    textAlign: 'center',
  },
  createActionCard: {
    backgroundColor: Colors.primary,
    minHeight: 80,
    justifyContent: 'center',
  },
  createActionText: {
    color: Colors.white,
    fontSize: 14,
    fontWeight: '600',
  },
  createActionSubtext: {
    color: Colors.white + 'CC',
    fontSize: 10,
    marginTop: 4,
    textAlign: 'center',
  },
  quickActionSubtext: {
    fontSize: 10,
    color: Colors.textLight,
    marginTop: 2,
    textAlign: 'center',
  },
  profilePreviewContainer: {
    marginTop: 20,
  },
  profilePreviewCard: {
    backgroundColor: Colors.primary + '30',
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: Colors.primary + '60',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  profilePreviewSection: {
    marginTop: 20,
    marginBottom: 20,
  },
  profilePreviewTextContainer: {
    flex: 1,
    marginLeft: 12,
  },
  profilePreviewText: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.clay,
  },
  profilePreviewSubtext: {
    fontSize: 12,
    color: Colors.text,
    marginTop: 2,
    fontWeight: '500',
  },
  loginPrompt: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  loginTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
    marginBottom: 24,
  },
  primaryButton: {
    // Gold: `Colors.primary` sobre la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
    textAlign: 'center',
  },
  // New header styles for better visual hierarchy
  headerCard: {
    marginHorizontal: 20,
    marginBottom: 24,
    borderRadius: 20,
    padding: 20,
    // Hoja opaca: el título y el subtítulo usan `Colors.text` (claro).
    backgroundColor: Colors.panel,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 8,
  },

  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  // Improved header layout styles
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  headerTitleSection: {
    alignItems: 'center',
    marginBottom: 16,
  },

});