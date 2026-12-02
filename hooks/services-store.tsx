import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/utils/api';
import { dateFromIso, toIsoDate } from '@/utils/date';
import { useUser } from '@/hooks/user-store';

export interface ServiceSchedule {
  dayOfWeek: number; // 0-6 (Sunday-Saturday)
  startTime: string; // HH:MM format
  endTime: string;   // HH:MM format
  maxSlots?: number; // How many slots per time period
}

export interface Service {
  id: string;
  providerId: string;
  title: string;
  description: string;
  category: string;
  price: number;
  duration: number; // minutes
  isOnline: boolean;
  location?: string;
  images?: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  isActive?: boolean;      // Whether this service is active/visible
  
  // New calendar integration fields
  startDate?: string;      // YYYY-MM-DD
  endDate?: string;        // YYYY-MM-DD  
  schedule?: ServiceSchedule[]; // Recurring schedule
  isScheduled: boolean;    // Whether this service has calendar integration
}

export interface ServiceReservation {
  id: string;
  serviceId: string;
  providerId: string;
  clientId: string;
  date: string;      // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  status: 'pending' | 'confirmed' | 'declined' | 'completed' | 'cancelled';
  createdAt: string;
  notes?: string;
}

interface ServicesContextType {
  services: Service[];
  reservations: ServiceReservation[];
  addService: (service: Omit<Service, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  updateService: (id: string, updates: Partial<Service>) => Promise<void>;
  deleteService: (id: string) => Promise<void>;
  getUserServices: (userId: string) => Service[];
  getServicesByCategory: (category: string) => Service[];
  
  // Calendar integration
  getServiceCalendarEvents: (serviceId: string) => any[];
  getAllServiceCalendarEvents: (userId: string) => any[];
  
  // Reservation methods
  createReservation: (reservation: Omit<ServiceReservation, 'id' | 'createdAt'>) => Promise<void>;
  updateReservationStatus: (id: string, status: ServiceReservation['status']) => Promise<void>;
  getServiceReservations: (serviceId: string) => ServiceReservation[];
  getUserReservations: (userId: string, type: 'provider' | 'client') => ServiceReservation[];
  isLoading: boolean;
  refetch: () => Promise<any>;
}

const ServicesContext = createContext<ServicesContextType | undefined>(undefined);

const SERVICES_STORAGE_KEY = '@rork_services';
const RESERVATIONS_STORAGE_KEY = '@rork_reservations';

export const ServicesProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const { currentUser } = useUser();
  const [reservations, setReservations] = useState<ServiceReservation[]>([]);

  // Fetch services from API
  const { data: services = [], isLoading, refetch } = useQuery({
    queryKey: ['services'],
    queryFn: async () => {
      return await apiRequest<any[]>('/api/services');
    }
  });

  // Load reservations from storage (keeping them local for now as per plan focus)
  useEffect(() => {
    const loadReservations = async () => {
      try {
        const storedReservations = await AsyncStorage.getItem(RESERVATIONS_STORAGE_KEY);
        if (storedReservations) {
          setReservations(JSON.parse(storedReservations));
        }
      } catch (error) {
        console.error('📋 Services Store: Error loading reservations:', error);
      }
    };
    loadReservations();
  }, []);

  const saveReservations = async (updatedReservations: ServiceReservation[]) => {
    try {
      await AsyncStorage.setItem(RESERVATIONS_STORAGE_KEY, JSON.stringify(updatedReservations));
    } catch (error) {
      console.error('📋 Services Store: Error saving reservations:', error);
    }
  };

  /**
   * DNR: usar SIEMPRE `apiRequest` (no `fetch` pelado). `apiRequest` adjunta
   * el JWT, tiene timeout para el plan free de Render y -lo importante- lanza
   * `ApiError` con el MENSAJE REAL del backend. Con `fetch` pelado el error
   * era genérico ("Failed to create service") y escondía la causa real
   * (p.ej. una columna faltante en Postgres).
   */
  const addServiceMutation = useMutation({
    mutationFn: async (serviceData: any) => {
      return await apiRequest<any>('/api/services', {
        method: 'POST',
        auth: true,
        body: serviceData,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['services'] });
    }
  });

  const updateServiceMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string, updates: any }) => {
      return await apiRequest<any>(`/api/services/${id}`, {
        method: 'PUT',
        auth: true,
        body: updates,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['services'] });
    }
  });

  const deleteServiceMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest<any>(`/api/services/${id}`, {
        method: 'DELETE',
        auth: true,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['services'] });
    }
  });

  const addService = async (serviceData: Omit<Service, 'id' | 'createdAt' | 'updatedAt'>) => {
    await addServiceMutation.mutateAsync(serviceData);
  };

  const updateService = async (id: string, updates: Partial<Service>) => {
    await updateServiceMutation.mutateAsync({ id, updates });
  };

  const deleteService = async (id: string) => {
    await deleteServiceMutation.mutateAsync(id);
  };

  const getUserServices = (userId: string): Service[] => {
    // DNR: comparar como string. `service.providerId` llega como number de la
    // API y `userId` es string -> con `===` nunca encontraba los servicios
    // propios.
    const userServices = services.filter(
      (service: Service) => String(service.providerId ?? '') === String(userId ?? '')
    );
    return userServices;
  };

  const getServicesByCategory = (category: string): Service[] => {
    return services.filter((service: Service) => service.category === category);
  };

  const createReservation = async (reservationData: Omit<ServiceReservation, 'id' | 'createdAt'>) => {
    try {
      const newReservation: ServiceReservation = {
        ...reservationData,
        id: `reservation-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: new Date().toISOString(),
      };

      const updatedReservations = [...reservations, newReservation];
      setReservations(updatedReservations);
      await saveReservations(updatedReservations);
    } catch (error) {
      console.error('📋 Services Store: Error creating reservation:', error);
      throw error;
    }
  };

  const updateReservationStatus = async (id: string, status: ServiceReservation['status']) => {
    try {
      const updatedReservations = reservations.map((reservation: ServiceReservation) =>
        reservation.id === id
          ? { ...reservation, status }
          : reservation
      );
      
      setReservations(updatedReservations);
      await saveReservations(updatedReservations);
    } catch (error) {
      console.error('📋 Services Store: Error updating reservation status:', error);
      throw error;
    }
  };

  const getServiceReservations = (serviceId: string): ServiceReservation[] => {
    return reservations.filter((reservation: ServiceReservation) => reservation.serviceId === serviceId);
  };

  const getUserReservations = (userId: string, type: 'provider' | 'client'): ServiceReservation[] => {
    const key = type === 'provider' ? 'providerId' : 'clientId';
    return reservations.filter((reservation: ServiceReservation) => reservation[key] === userId);
  };

  // Generate calendar events from service schedules
  const generateDatesBetween = (startDateStr: string, endDateStr: string): Date[] => {
    try {
      const dates: Date[] = [];
      // `new Date('YYYY-MM-DD')` se parsea como UTC midnight: en Argentina
      // (UTC-3) el día correría para atrás. Parseamos la fecha local.
      const start = dateFromIso(startDateStr);
      const end = dateFromIso(endDateStr);

      if (!start || !end) return [];

      // Si el rango viene invertido (fecha fin antes de la fecha inicio), el
      // while no it'da una sola vez y el servicio quedaba SIN agenda para
      // reservar. Se invierte el rango en vez de devolver una lista vacía.
      const from = start <= end ? start : end;
      const to = start <= end ? end : start;

      const current = new Date(from);
      // Safety cap: max 90 days to prevent infinite loops or memory issues
      const maxDays = 90;
      let dayCount = 0;

      while (current <= to && dayCount < maxDays) {
        dates.push(new Date(current));
        current.setDate(current.getDate() + 1);
        dayCount++;
      }
      return dates;
    } catch (e) {
      return [];
    }
  };

  const getServiceCalendarEvents = (serviceId: string): any[] => {
    const service = services.find((s: Service) => s.id === serviceId);
    if (!service || !service.isScheduled || !service.schedule || !service.startDate || !service.endDate) {
      return [];
    }

    const events: any[] = [];
    // La ventana del servicio arranca en `startDate`, pero si ese dia ya
    // paso se genera desde HOY: si no, los 90 dias de la ventana caian
    // enteros en el pasado y el servicio no tenia ningun turno reservable.
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const inicio = dateFromIso(service.startDate);
    const desde = inicio && inicio > hoy ? inicio : hoy;
    const dates = generateDatesBetween(toIsoDate(desde), service.endDate);
    
    dates.forEach(date => {
      const dayOfWeek = date.getDay();
      const daySchedules = service.schedule!.filter((s: ServiceSchedule) => s.dayOfWeek === dayOfWeek);
      
      daySchedules.forEach((schedule: ServiceSchedule) => {
        if (!schedule.startTime) return;
        const eventDate = toIsoDate(date); // YYYY-MM-DD format
        
        events.push({
          id: `service-slot-${service.id}-${eventDate}-${schedule.startTime}`,
          title: service.title,
          description: service.description,
          date: eventDate,
          startTime: schedule.startTime,
          endTime: schedule.endTime || '',
          location: service.location,
          isOnline: service.isOnline,
          maxParticipants: schedule.maxSlots || 1,
          currentParticipants: 0,
          price: service.price,
          category: service.category,
          providerId: service.providerId,
          tags: ['service-slot', `serviceId:${service.id}`],
          isServiceSlot: true,
          serviceId: service.id,
        });
      });
    });
    
    return events;
  };

  const getAllServiceCalendarEvents = (userId: string): any[] => {
    const userServices = getUserServices(userId).filter((service: Service) => service.isScheduled);
    const allEvents: any[] = [];
    
    if (__DEV__) {
      console.log('🔍 Services Store: Getting calendar events for userId:', userId);
      console.log('🔍 Services Store: User scheduled services:', userServices.length, userServices.map(s => ({ id: s.id, title: s.title, isScheduled: s.isScheduled })));
    }
    
    userServices.forEach(service => {
      const serviceEvents = getServiceCalendarEvents(service.id);
      if (__DEV__) console.log('🔍 Services Store: Generated', serviceEvents.length, 'events for service:', service.title);
      allEvents.push(...serviceEvents);
    });
    
    if (__DEV__) console.log('📅 Generated total', allEvents.length, 'service calendar events for user:', userId);
    return allEvents;
  };

  return (
    <ServicesContext.Provider value={{
      services,
      reservations,
      addService,
      updateService,
      deleteService,
      getUserServices,
      getServicesByCategory,
      getServiceCalendarEvents,
      getAllServiceCalendarEvents,
      createReservation,
      updateReservationStatus,
      getServiceReservations,
      getUserReservations,
      isLoading,
      refetch,
    }}>
      {children}
    </ServicesContext.Provider>
  );
};

export const useServices = (): ServicesContextType => {
  const context = useContext(ServicesContext);
  if (!context) {
    // Return safe fallback values instead of throwing error
    console.warn('useServices called outside ServicesProvider, returning defaults');
    return {
      services: [],
      reservations: [],
      addService: async () => { 
        console.warn('addService called without provider'); 
      },
      updateService: async () => { 
        console.warn('updateService called without provider'); 
      },
      deleteService: async () => { 
        console.warn('deleteService called without provider'); 
      },
      getUserServices: () => [],
      getServicesByCategory: () => [],
      getServiceCalendarEvents: () => [],
      getAllServiceCalendarEvents: () => [],
      createReservation: async () => { 
        console.warn('createReservation called without provider'); 
      },
      updateReservationStatus: async () => { 
        console.warn('updateReservationStatus called without provider'); 
      },
      getServiceReservations: () => [],
      getUserReservations: () => [],
      isLoading: false,
      refetch: async () => { console.warn('refetch called without provider'); },
    };
  }
  return context;
};