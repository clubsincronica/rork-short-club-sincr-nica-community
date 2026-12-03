import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Image,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MapPin, Navigation, Search, Users, RefreshCw, Sparkles } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { Colors } from '@/constants/colors';
import { User } from '@/types/user';
import { useUser, normalizeUser } from '@/hooks/user-store';
import { apiRequest } from '@/utils/api';

interface LocationData {
  latitude: number;
  longitude: number;
}

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function userActivities(user: User): string[] {
  const list = [...(user.specialties || []), ...(user.interests || [])];
  return Array.from(new Set(list.filter(Boolean)));
}

/**
 * Cuentas de prueba creadas por health checks y tests automáticos: no son
 * miembros reales de la comunidad, así que no se listan en el directorio.
 */
function isTestAccount(user: User): boolean {
  const email = (user.email || '').toLowerCase();
  const name = (user.name || '').toLowerCase().trim();
  return (
    email.endsWith('@example.com') ||
    email.endsWith('@test.com') ||
    email.startsWith('healthcheck_') ||
    name.startsWith('health check') ||
    name.startsWith('ozzy test')
  );
}

export default function CommunityScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { currentUser } = useUser();

  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [activity, setActivity] = useState<string>('all');
  const [userLocation, setUserLocation] = useState<LocationData | null>(null);
  const [locationPermission, setLocationPermission] = useState(false);
  const [locationResolved, setLocationResolved] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Directorio público real: todos los usuarios registrados.
      const data = await apiRequest<any[]>('/api/users');
      const normalized = (Array.isArray(data) ? data : [])
        .map(normalizeUser)
        .filter((user) => Boolean(user.email) && !isTestAccount(user));
      setUsers(normalized);
    } catch (err: any) {
      if (__DEV__) console.error('Community: no se pudieron cargar los usuarios:', err);
      setError(err?.message || 'No pudimos cargar la comunidad.');
    } finally {
      setLoading(false);
    }
  }, []);

  const requestLocation = useCallback(async () => {
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
          navigator.geolocation.getCurrentPosition(
            (position) => {
              setUserLocation({
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
              });
              setLocationPermission(true);
              setLocationResolved(true);
            },
            () => {
              setLocationResolved(true);
            },
            { timeout: 8000, maximumAge: 60000 }
          );
          return;
        }
        setLocationResolved(true);
        return;
      }

      const Location = await import('expo-location');
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const location = await Location.getCurrentPositionAsync({});
        setUserLocation({
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        });
        setLocationPermission(true);
      }
    } catch {
      // Sin ubicación: usamos la del perfil si existe.
    } finally {
      setLocationResolved(true);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    requestLocation();
  }, [requestLocation]);

  // Fallback: si el navegador no da ubicación, usamos la del perfil.
  const effectiveLocation = useMemo<LocationData | null>(() => {
    if (userLocation) return userLocation;
    if (currentUser?.coordinates) return currentUser.coordinates;
    return null;
  }, [userLocation, currentUser?.coordinates]);

  const activities = useMemo(() => {
    const set = new Set<string>();
    users.forEach((user) => userActivities(user).forEach((item) => set.add(item)));
    return Array.from(set).sort((a, b) => a.localeCompare(b)).slice(0, 12);
  }, [users]);

  const distanceFor = useCallback(
    (user: User): number | undefined => {
      if (!effectiveLocation || !user.coordinates) return undefined;
      return calculateDistance(
        effectiveLocation.latitude,
        effectiveLocation.longitude,
        user.coordinates.latitude,
        user.coordinates.longitude
      );
    },
    [effectiveLocation]
  );

  const visibleUsers = useMemo(() => {
    const term = query.trim().toLowerCase();

    const filtered = users.filter((user) => {
      const matchesActivity =
        activity === 'all' || userActivities(user).includes(activity);
      if (!matchesActivity) return false;
      if (!term) return true;

      const haystack = [
        user.name,
        user.location || '',
        ...userActivities(user),
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(term);
    });

    return filtered.sort((a, b) => {
      const distanceA = distanceFor(a);
      const distanceB = distanceFor(b);
      if (distanceA != null && distanceB != null) return distanceA - distanceB;
      if (distanceA != null) return -1;
      if (distanceB != null) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [users, query, activity, distanceFor]);

  const openProfile = (user: User) => {
    const distance = distanceFor(user);
    router.push({
      pathname: '/user-profile',
      params: {
        userId: user.id,
        userName: user.name,
        userLocation: user.location || '',
        distance: distance != null ? distance.toFixed(1) : '',
      },
    });
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Comunidad</Text>
          <Text style={styles.subtitle}>
            {users.length} {users.length === 1 ? 'persona registrada' : 'personas registradas'}
          </Text>
        </View>
        <TouchableOpacity
          style={styles.refreshButton}
          onPress={loadUsers}
          accessibilityLabel="Recargar comunidad"
        >
          <RefreshCw size={18} color={Colors.text} />
        </TouchableOpacity>
      </View>

      <View style={styles.searchContainer}>
        <Search size={18} color={Colors.textLight} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar por nombre, actividad o lugar..."
          placeholderTextColor={Colors.textLight}
          autoCapitalize="none"
        />
      </View>

      {activities.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filtersContainer}
          contentContainerStyle={styles.filtersContent}
        >
          <TouchableOpacity
            style={[styles.chip, activity === 'all' && styles.chipActive]}
            onPress={() => setActivity('all')}
          >
            <Users size={14} color={activity === 'all' ? Colors.white : Colors.text} />
            <Text style={[styles.chipText, activity === 'all' && styles.chipTextActive]}>
              Todos
            </Text>
          </TouchableOpacity>
          {activities.map((item) => (
            <TouchableOpacity
              key={item}
              style={[styles.chip, activity === item && styles.chipActive]}
              onPress={() => setActivity(item)}
            >
              <Sparkles size={14} color={activity === item ? Colors.white : Colors.text} />
              <Text style={[styles.chipText, activity === item && styles.chipTextActive]}>
                {item}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          <View style={styles.stateContainer}>
            <ActivityIndicator color={Colors.primary} size="large" />
            <Text style={styles.stateText}>Cargando comunidad...</Text>
          </View>
        ) : error ? (
          <View style={styles.stateContainer}>
            <Text style={styles.stateTitle}>No pudimos cargar la comunidad</Text>
            <Text style={styles.stateText}>{error}</Text>
            <TouchableOpacity style={styles.retryButton} onPress={loadUsers}>
              <Text style={styles.retryButtonText}>Reintentar</Text>
            </TouchableOpacity>
          </View>
        ) : visibleUsers.length === 0 ? (
          <View style={styles.stateContainer}>
            <Users size={44} color={Colors.textLight} />
            <Text style={styles.stateTitle}>
              {users.length === 0 ? 'Todavía no hay usuarios' : 'Sin resultados'}
            </Text>
            <Text style={styles.stateText}>
              {users.length === 0
                ? 'Cuando se registren personas van a aparecer acá.'
                : 'Probá con otro nombre o quitá el filtro de actividad.'}
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.resultsCount}>
              {visibleUsers.length} {visibleUsers.length === 1 ? 'resultado' : 'resultados'}
              {effectiveLocation ? ' · ordenados por cercanía' : ' · ordenados por nombre'}
            </Text>

            {visibleUsers.map((user) => {
              const distance = distanceFor(user);
              const activitiesText = userActivities(user).join(' · ');
              const initial = (user.name || '?').trim().charAt(0).toUpperCase();

              return (
                <TouchableOpacity
                  key={user.id}
                  style={styles.userCard}
                  onPress={() => openProfile(user)}
                  accessibilityLabel={`Ver perfil de ${user.name}`}
                >
                  {user.avatar ? (
                    <Image source={{ uri: user.avatar }} style={styles.avatar} />
                  ) : (
                    <View style={styles.avatarFallback}>
                      <Text style={styles.avatarInitial}>{initial}</Text>
                    </View>
                  )}

                  <View style={styles.userInfo}>
                    <View style={styles.nameRow}>
                      <Text style={styles.userName} numberOfLines={1}>
                        {user.name}
                      </Text>
                      {user.isServiceProvider && (
                        <View style={styles.providerBadge}>
                          <Text style={styles.providerBadgeText}>Anfitrión</Text>
                        </View>
                      )}
                    </View>

                    {activitiesText ? (
                      <Text style={styles.userActivities} numberOfLines={1}>
                        {activitiesText}
                      </Text>
                    ) : (
                      <Text style={styles.userActivitiesMuted} numberOfLines={1}>
                        Miembro de la comunidad
                      </Text>
                    )}

                    <View style={styles.locationRow}>
                      <MapPin size={12} color={Colors.textLight} />
                      <Text style={styles.userLocation} numberOfLines={1}>
                        {user.location || 'Ubicación no indicada'}
                        {distance != null ? ` · ${distance.toFixed(1)} km` : ''}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}
      </ScrollView>

      {locationResolved && !locationPermission && (
        <View style={styles.permissionNotice}>
          <Navigation size={16} color={Colors.textOnGold} />
          <Text style={styles.permissionText}>
            {effectiveLocation
              ? 'Usando la ubicación de tu perfil para ordenar por cercanía.'
              : 'Activá la ubicación para ordenar por cercanía.'}
          </Text>
          <TouchableOpacity onPress={requestLocation}>
            <Text style={styles.permissionAction}>Activar</Text>
          </TouchableOpacity>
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
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: Colors.text,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.textLight,
    marginTop: 2,
  },
  refreshButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 20,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: Colors.text,
  },
  filtersContainer: {
    maxHeight: 56,
    marginTop: 12,
  },
  filtersContent: {
    paddingHorizontal: 20,
    gap: 8,
    alignItems: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    marginRight: 8,
  },
  chipActive: {
    // Gold: `Colors.primary` (#16293a) sobre el fondo de la página = 1.18:1
    // => el chip activo no se distinguía (ni del fondo ni del chip inactivo).
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.text,
  },
  chipTextActive: {
    color: Colors.textOnGold,
  },
  list: {
    flex: 1,
    marginTop: 8,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  resultsCount: {
    fontSize: 13,
    color: Colors.textLight,
    marginBottom: 12,
    fontWeight: '500',
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primary,
  },
  avatarInitial: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.white,
  },
  userInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  userName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flexShrink: 1,
  },
  providerBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: Colors.gold,
  },
  providerBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textOnGold,
  },
  userActivities: {
    fontSize: 13,
    color: Colors.text,
    marginTop: 3,
  },
  userActivitiesMuted: {
    fontSize: 13,
    color: Colors.textLight,
    marginTop: 3,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 5,
  },
  userLocation: {
    fontSize: 12,
    color: Colors.textLight,
    flexShrink: 1,
  },
  stateContainer: {
    alignItems: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
    gap: 10,
  },
  stateTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
  },
  stateText: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    // Gold: `Colors.primary` sobre la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
  },
  retryButtonText: {
    color: Colors.textOnGold,
    fontWeight: '600',
    fontSize: 14,
  },
  permissionNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  permissionText: {
    flex: 1,
    fontSize: 12,
    color: Colors.textOnGold,
    fontWeight: '500',
  },
  permissionAction: {
    fontSize: 12,
    color: Colors.textOnGold,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
