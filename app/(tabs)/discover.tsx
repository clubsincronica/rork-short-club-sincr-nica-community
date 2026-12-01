import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet, ScrollView, TextInput, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Search, Filter } from 'lucide-react-native';
import { ServiceCard } from '@/components/ServiceCard';
import { LodgingCard } from '@/components/LodgingCard';
import { CategoryFilter } from '@/components/CategoryFilter';
import { OnTodayBoard } from '@/components/OnTodayBoard';
import { TouchableScale } from '@/components/TouchableScale';
import { AccessibleText, Heading } from '@/components/AccessibleText';
import { SkeletonCard } from '@/components/SkeletonLoader';
import { useDebounce } from '@/hooks/useDebounce';
import { useServices } from '@/hooks/services-store';
import { useLodging } from '@/hooks/lodging-store';
import { ServiceCategory, Service, Lodging } from '@/types/user';
import { Colors } from '@/constants/colors';
import { useCalendar } from '@/hooks/calendar-store';
import { useUser } from '@/hooks/user-store';
import { useRouter } from 'expo-router';

type ViewMode = 'services' | 'lodging';

/**
 * Normaliza un servicio del backend al shape de `Service`.
 *
 * La API devuelve `provider_name`/`provider_avatar` planos (JOIN con users),
 * `price` como string y sin `provider` embebido; los cards esperan un objeto
 * `provider` y números.
 */
function normalizeService(raw: any): Service {
  return {
    id: String(raw?.id ?? ''),
    providerId: String(raw?.providerId ?? raw?.provider_id ?? ''),
    provider: {
      id: String(raw?.providerId ?? raw?.provider_id ?? ''),
      name: raw?.provider_name || 'Proveedor',
      avatar: raw?.provider_avatar || '',
    } as Service['provider'],
    title: raw?.title ?? '',
    description: raw?.description ?? '',
    category: (raw?.category ?? 'healing') as ServiceCategory,
    price: Number(raw?.price ?? 0),
    duration: Number(raw?.duration ?? 60),
    images: Array.isArray(raw?.images) ? raw.images : [],
    location: raw?.location ?? undefined,
    isOnline: Boolean(raw?.isOnline ?? raw?.is_online ?? false),
    rating: Number(raw?.rating ?? 0),
    reviewCount: Number(raw?.reviewCount ?? raw?.review_count ?? 0),
    tags: Array.isArray(raw?.tags) ? raw.tags : [],
  };
}

/** Ídem para alojamiento: `host_name`/`host_avatar` planos → objeto `host`. */
function normalizeLodging(raw: any): Lodging {
  return {
    id: String(raw?.id ?? ''),
    hostId: String(raw?.hostId ?? raw?.host_id ?? ''),
    host: {
      id: String(raw?.hostId ?? raw?.host_id ?? ''),
      name: raw?.host_name || 'Anfitrión',
      avatar: raw?.host_avatar || '',
    } as Lodging['host'],
    title: raw?.title ?? '',
    description: raw?.description ?? '',
    type: (raw?.type ?? 'retreat-center') as Lodging['type'],
    pricePerNight: Number(raw?.pricePerNight ?? raw?.price_per_night ?? 0),
    images: Array.isArray(raw?.images) ? raw.images : [],
    location: raw?.location ?? '',
    amenities: Array.isArray(raw?.amenities) ? raw.amenities : [],
    maxGuests: Number(raw?.maxGuests ?? raw?.max_guests ?? 1),
    rating: Number(raw?.rating ?? 0),
    reviewCount: Number(raw?.reviewCount ?? raw?.review_count ?? 0),
    availableDates: Array.isArray(raw?.availableDates) ? raw.availableDates : [],
  };
}

export default function DiscoverScreen() {
  const insets = useSafeAreaInsets();
  const { upcomingEvents } = useCalendar();
  const { currentUser } = useUser();
  const router = useRouter();

  // Datos reales desde el backend (los mocks quedaron fuera).
  const { services: rawServices, isLoading: servicesLoading } = useServices();
  const { lodgings: rawLodgings, isLoading: lodgingLoading, fetchLodgings } = useLodging();

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | 'all'>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('services');

  // El store de lodging sólo trae los datos al montar (no hay provider).
  useEffect(() => {
    fetchLodgings();
  }, []);

  const isLoading = servicesLoading || lodgingLoading;

  const services = useMemo(() => rawServices.map(normalizeService), [rawServices]);
  const lodgings = useMemo(() => rawLodgings.map(normalizeLodging), [rawLodgings]);

  const debouncedSearchQuery = useDebounce(searchQuery, 300);

  const filteredServices = useMemo(() => {
    let filtered = services;

    if (selectedCategory !== 'all') {
      filtered = filtered.filter(service => service.category === selectedCategory);
    }

    if (debouncedSearchQuery.trim()) {
      const query = debouncedSearchQuery.toLowerCase();
      filtered = filtered.filter(service =>
        service.title.toLowerCase().includes(query) ||
        service.description.toLowerCase().includes(query) ||
        service.provider.name.toLowerCase().includes(query) ||
        service.tags.some(tag => tag.toLowerCase().includes(query))
      );
    }

    return filtered;
  }, [services, debouncedSearchQuery, selectedCategory]);

  const filteredLodging = useMemo(() => {
    let filtered = lodgings;

    if (debouncedSearchQuery.trim()) {
      const query = debouncedSearchQuery.toLowerCase();
      filtered = filtered.filter(lodging =>
        lodging.title.toLowerCase().includes(query) ||
        lodging.description.toLowerCase().includes(query) ||
        lodging.host.name.toLowerCase().includes(query) ||
        lodging.location.toLowerCase().includes(query)
      );
    }

    return filtered;
  }, [lodgings, debouncedSearchQuery]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView style={styles.scrollContainer} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.headerContent}>
            <View style={styles.greeting}>
              <AccessibleText style={styles.welcomeText}>CLUB SINCRÓNICA · MAR DEL PLATA</AccessibleText>
              <Heading level={1} style={styles.titleText}>microCósmos</Heading>
              <AccessibleText style={styles.seasonText}>VERANO 26/27</AccessibleText>
              <AccessibleText style={styles.subtitleText}>tu universo interno despierta</AccessibleText>
              <AccessibleText style={styles.heroNote}>
                navegaciones de la consciencia en 10 auriculares
              </AccessibleText>
            </View>
            
            <View style={styles.searchContainer}>
              <View style={styles.searchInputContainer}>
                <Search size={20} color={Colors.textLight} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Buscar servicios, practicantes o lugares..."
                  placeholderTextColor={Colors.textLight}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  testID="search-input"
                />
              </View>
              <TouchableScale 
                style={styles.filterButton} 
                testID="filter-button"
                accessibilityLabel="Filtros de búsqueda"
                accessibilityHint="Abre las opciones de filtrado"
              >
                <Filter size={20} color={Colors.gold} />
              </TouchableScale>
            </View>
            
            <View style={styles.viewModeContainer}>
              <TouchableScale
                style={[styles.viewModeButton, viewMode === 'services' && styles.activeViewMode]}
                onPress={() => setViewMode('services')}
                testID="services-tab"
                accessibilityLabel="Ver servicios"
                accessibilityState={{ selected: viewMode === 'services' }}
              >
                <AccessibleText style={[styles.viewModeText, viewMode === 'services' && styles.activeViewModeText]}>
                  Servicios
                </AccessibleText>
              </TouchableScale>
              <TouchableScale
                style={[styles.viewModeButton, viewMode === 'lodging' && styles.activeViewMode]}
                onPress={() => setViewMode('lodging')}
                testID="lodging-tab"
                accessibilityLabel="Ver alojamientos"
                accessibilityState={{ selected: viewMode === 'lodging' }}
              >
                <AccessibleText style={[styles.viewModeText, viewMode === 'lodging' && styles.activeViewModeText]}>
                  Alojamiento
                </AccessibleText>
              </TouchableScale>
            </View>
          </View>
        </View>

        <View style={styles.content}>
          <OnTodayBoard 
            events={upcomingEvents} 
            onEventPress={event => {
              if (!currentUser) {
                // En web, Alert.alert es un no-op (static alert{}); usar window.alert
                if (typeof window !== 'undefined') {
                  window.alert('Iniciar sesión\n\nNecesitás iniciar sesión para reservar un evento.');
                }
                router.push('/login');
                return;
              }
              // Navegación directa al detail screen
              router.push({
                pathname: '/event-detail',
                params: { eventId: event.id, eventName: event.title },
              });
            }}
          />

          {viewMode === 'services' && (
            <CategoryFilter
              selectedCategory={selectedCategory}
              onCategoryChange={setSelectedCategory}
            />
          )}

          <View style={styles.resultsContainer}>
            <AccessibleText 
              style={styles.resultsText}
              accessibilityLiveRegion="polite"
            >
              {viewMode === 'services' 
                ? `${filteredServices.length} servicios encontrados`
                : `${filteredLodging.length} lugares encontrados`
              }
            </AccessibleText>
          </View>

          {isLoading ? (
            <View style={styles.loadingContainer}>
              {Array.from({ length: 3 }).map((_, index) => (
                <SkeletonCard key={`skeleton-${index}`} showAvatar={true} lines={3} />
              ))}
            </View>
          ) : viewMode === 'services' ? (
            filteredServices.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyTitle}>Todavía no hay servicios publicados</Text>
                <Text style={styles.emptyText}>
                  Cuando un proveedor publique uno, va a aparecer acá.
                </Text>
              </View>
            ) : (
              <View style={styles.servicesContainer}>
                {filteredServices.map((service) => (
                  <ServiceCard
                    key={service.id}
                    service={service}
                    onPress={() =>
                      router.push({
                        pathname: '/service-detail',
                        params: { serviceId: service.id, serviceName: service.title },
                      })
                    }
                  />
                ))}
              </View>
            )
          ) : filteredLodging.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Text style={styles.emptyTitle}>Todavía no hay alojamientos</Text>
              <Text style={styles.emptyText}>
                Cuando se publique uno, va a aparecer acá.
              </Text>
            </View>
          ) : (
            <View style={styles.lodgingContainer}>
              {filteredLodging.map((lodging) => (
                <LodgingCard
                  key={lodging.id}
                  lodging={lodging}
                  onPress={() =>
                    router.push({
                      pathname: '/lodging-detail',
                      params: { lodgingId: lodging.id, lodgingName: lodging.title },
                    })
                  }
                />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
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
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  greeting: {
    marginBottom: 24,
  },
  welcomeText: {
    fontSize: 11,
    letterSpacing: 2,
    fontWeight: '600',
    color: Colors.clay,
    marginBottom: 6,
  },
  titleText: {
    fontSize: 36,
    fontWeight: '700',
    letterSpacing: -0.5,
    color: Colors.textOnDark,
    marginBottom: 2,
  },
  seasonText: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 4,
    color: Colors.accent,
    marginBottom: 10,
  },
  subtitleText: {
    fontSize: 16,
    color: Colors.textOnDark,
  },
  heroNote: {
    fontSize: 13,
    color: Colors.textMuted,
    marginTop: 4,
  },
  searchContainer: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  searchInputContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    color: Colors.text,
  },
  filterButton: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 14,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  viewModeContainer: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  viewModeButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  activeViewMode: {
    backgroundColor: Colors.gold,
  },
  viewModeText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  activeViewModeText: {
    color: Colors.textOnGold,
    fontWeight: '700',
  },
  content: {
    flex: 1,
    backgroundColor: Colors.background,
    paddingBottom: 40,
  },
  resultsContainer: {
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  resultsText: {
    fontSize: 14,
    color: Colors.textLight,
    fontWeight: '500',
  },
  servicesContainer: {
    paddingBottom: 20,
  },
  lodgingContainer: {
    paddingBottom: 20,
  },
  foodContainer: {
    paddingBottom: 20,
  },
  loadingContainer: {
    paddingHorizontal: 20,
  },
  emptyContainer: {
    paddingHorizontal: 20,
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyText: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
  },
});