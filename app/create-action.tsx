import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import {
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Users,
  DollarSign,
  Globe,
  Tag,
  ArrowLeft,
  Check,
  Plus,
  ImageIcon,
  Type,
  FileText,
  Package,
  Briefcase,
  ChevronRight,
  Delete as TrashIcon,
} from '@/components/SmartIcons';
import { router, useLocalSearchParams } from 'expo-router';
import { useCalendar } from '@/hooks/calendar-store';
import { useUser } from '@/hooks/user-store';
import { useServices } from '@/hooks/services-store';
import { useProducts } from '@/hooks/products-store';
import { useLodging } from '@/hooks/lodging-store';
import { Colors, Gradients } from '@/constants/colors';
import { DateField } from '@/components/DateField';
import { TimeField } from '@/components/TimeField';
import { TimeRangePickerModal, timeToMinutes } from '@/components/TimePickerModal';
import { CommissionBreakdown } from '@/components/CommissionBreakdown';
import { arToIso, formatDateAR, isValidDate } from '@/utils/date';
import { formatPrice } from '@/constants/currency';
import type { ServiceCategory } from '@/types/user';

type ActionType = 'event' | 'service' | 'product' | 'lodging';

interface ActionData {
  type: ActionType;
  title: string;
  description: string;
  price: string;
  isFree: boolean;
  isActive: boolean;
  availableSpots: string;
  permissions: string[];
  // Event-specific
  isRecurring: boolean;
  recurringStartDate: string;
  recurringEndDate: string;
  /** Días del evento recurrente (nombres: 'monday'...). 0 = domingo. */
  recurringDays: string[];
  eventDate: string;
  eventTime: string;
  eventEndTime: string;
  /** Etiquetas del evento (separadas por coma). */
  tags: string;
  /** Aclaración textual del punto de encuentro (email de confirmación). */
  meetingPoint: string;
  /** Si es false, la ubicación NO se incluye en el email de confirmación. */
  includeLocationInEmail: boolean;

  // Service-specific
  duration: string;

  // Service calendar integration
  hasSchedule: boolean;
  startDate: string;      // Service availability start date
  endDate: string;        // Service availability end date
  selectedDays: string[]; // Days of week: ['monday', 'wednesday', 'friday']
  timeSlots: string[];    // Time slots: ['10:00-12:00', '14:00-16:00']

  // Lodging-specific
  lodgingType: string;    // 'retreat-center', 'healing-space', 'eco-lodge', 'spiritual-sanctuary', 'wellness-resort'
  maxGuests: string;
  amenities: string[];
  images: string[];

  // Common
  category: string;
  location: string;
  isOnline: boolean;
  maxParticipants: string;
}

/**
 * Días de la semana en la convención del backend: **0 = domingo ... 6 = sábado**
 * (igual que `services.schedule.dayOfWeek`, que usa `Date.getDay()`).
 * El selector de la app muestra los días en orden lunes→domingo, así que el
 * índice del chip NO es el número del backend.
 */
const RECURRING_DAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

/** 'wednesday' -> 3 · 3 -> 'wednesday' */
const recurringDayToIndex = (day: string): number =>
  RECURRING_DAY_INDEX[String(day || '').trim().toLowerCase()] ?? -1;

const RECURRING_DAY_NAMES = [
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
];

/** 3 -> 'wednesday' (para cargar una serie al editar) */
const recurringIndexToName = (index: number): string =>
  RECURRING_DAY_NAMES[index] ?? '';

const VALID_ACTION_TYPES: ActionType[] = ['event', 'service', 'product', 'lodging'];

const CATEGORIES = {
  event: [
    { id: 'talleres', label: 'Talleres', icon: '🎨' },
    { id: 'ceremonias', label: 'Ceremonias', icon: '🕯️' },
    { id: 'retiros', label: 'Retiros', icon: '🏔️' },
    { id: 'clases-grupales', label: 'Clases Grupales', icon: '👥' },
    { id: 'conferencias', label: 'Conferencias', icon: '🎤' },
  ],
  service: [
    { id: 'yoga', label: 'Yoga', icon: '🧘‍♀️' },
    { id: 'meditacion', label: 'Meditación', icon: '🧘' },
    { id: 'sanacion', label: 'Sanación', icon: '✨' },
    { id: 'coaching', label: 'Coaching', icon: '💪' },
    { id: 'terapia', label: 'Terapia', icon: '🌱' },
    { id: 'nutricion', label: 'Nutrición', icon: '🥗' },
  ],
  product: [
    { id: 'cristales', label: 'Cristales', icon: '💎' },
    { id: 'aceites', label: 'Aceites', icon: '🫙' },
    { id: 'libros', label: 'Libros', icon: '📚' },
    { id: 'artesanias', label: 'Artesanías', icon: '🎨' },
    { id: 'suplementos', label: 'Suplementos', icon: '💊' },
  ],
  lodging: [
    { id: 'retreat-center', label: 'Centro de Retiros', icon: '🏔️' },
    { id: 'healing-space', label: 'Espacio de Sanación', icon: '✨' },
    { id: 'eco-lodge', label: 'Eco-Lodge', icon: '🌿' },
    { id: 'spiritual-sanctuary', label: 'Santuario Espiritual', icon: '🕉️' },
    { id: 'wellness-resort', label: 'Resort de Bienestar', icon: '🧘' },
  ],
};

export default function CreateActionScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams();
  const { currentUser } = useUser();
  const { addEvent, updateEvent, deleteEvent, events } = useCalendar();
  const { addService, updateService, deleteService, services } = useServices();
  const { addProduct, updateProduct, deleteProduct, products } = useProducts();
  const { addLodging, updateLodging, deleteLodging, lodgings } = useLodging();

  // Edit mode detection
  const isEditMode = params.itemId ? true : false;
  const editItemId = params.itemId as string;
  const editItemType = params.itemType as string;

  // Tipo pedido por la ruta (`/create-action?type=event`): el botón "+" del
  // calendario entra directo al formulario de evento, sin pasar por la
  // pantalla de elegir tipo (2026-12-04: se unificó `add-event` con este flow).
  const requestedType = String(params.type ?? '').trim().toLowerCase() as ActionType;
  const hasRequestedType = VALID_ACTION_TYPES.includes(requestedType);
  const initialType: ActionType =
    isEditMode && editItemType
      ? (editItemType as ActionType)
      : hasRequestedType
        ? requestedType
        : 'event';

  console.log('CreateAction: Edit mode:', isEditMode, 'ItemID:', editItemId, 'Type:', editItemType);

  const [currentStep, setCurrentStep] = useState(isEditMode || hasRequestedType ? 2 : 1); // Paso 2 si editamos o si vino el tipo por la URL
  const totalSteps = 4;
  const [isTimeSlotModalVisible, setIsTimeSlotModalVisible] = useState(false);

  const [actionData, setActionData] = useState<ActionData>({
    type: initialType,
    title: '',
    description: '',
    price: '',
    isFree: false,
    isActive: true,
    availableSpots: '10',
    permissions: [],
    // Event-specific
    isRecurring: false,
    recurringStartDate: '',
    recurringEndDate: '',
    recurringDays: [],
    eventDate: '',
    eventTime: '',
    eventEndTime: '',
    tags: '',
    meetingPoint: '',
    includeLocationInEmail: true,
    // Service-specific
    duration: '60',
    // Service calendar integration
    hasSchedule: false,
    startDate: '',
    endDate: '',
    selectedDays: [],
    timeSlots: [],
    // Lodging-specific
    lodgingType: '',
    maxGuests: '4',
    amenities: [],
    images: [],
    // Common
    category: '',
    location: '',
    isOnline: false,
    maxParticipants: '10',
  });

  const updateData = (field: keyof ActionData, value: any) => {
    setActionData(prev => ({ ...prev, [field]: value }));
  };

  /**
   * Elige la hora de INICIO y recalcula la de FIN si ya no queda atrás.
   *
   * Antes la hora se tipeaba en dos campos sueltos y el error (fin antes que
   * inicio) sólo aparecía al final del flujo. Ahora, con el selector táctil,
   * al elegir el inicio se propone un fin coherente y el error se muestra
   * debajo del campo, en el momento.
   */
  const setEventStartTime = (value: string) => {
    setActionData(prev => {
      const duration = parseInt(prev.duration) || 60;
      const proposedEnd = calculateEndTime(value, duration);
      const currentEnd = prev.eventEndTime;
      const needsNewEnd =
        !currentEnd ||
        (!!value && timeToMinutes(currentEnd) <= timeToMinutes(value));
      return {
        ...prev,
        eventTime: value,
        eventEndTime: needsNewEnd ? proposedEnd : currentEnd,
      };
    });
  };

  /**
   * Error de la hora de fin, mostrado EN EL MOMENTO (no sólo al enviar).
   * `null` cuando no hay problema.
   */
  const eventTimeError: string | null = useMemo(() => {
    const start = actionData.eventTime;
    const end = actionData.eventEndTime;
    if (!start || !end) return null;
    if (timeToMinutes(end) <= timeToMinutes(start)) {
      return 'La hora de fin tiene que ser posterior a la de inicio.';
    }
    return null;
  }, [actionData.eventTime, actionData.eventEndTime]);

  /**
   * Elige la foto del evento/producto y la deja como data-URI en
   * `actionData.images[0]`. Se comprime en el dispositivo (quality 0.5)
   * porque viaja en el body JSON y se guarda en la base de datos.
   */
  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.5,
        base64: true,
      });

      if (result.canceled) return;

      const asset = result.assets?.[0];
      if (!asset?.base64) {
        Alert.alert('No se pudo leer la imagen', 'Probá con otra foto o con un formato JPG/PNG.');
        return;
      }

      const mime = asset.mimeType || 'image/jpeg';
      const dataUri = `data:${mime};base64,${asset.base64}`;

      // El backend acepta imágenes de hasta 4MB decodificadas; frenamos antes
      // de mandar algo que sabemos que va a ser rechazado.
      if (dataUri.length > 5_000_000) {
        Alert.alert('Foto muy pesada', 'Elegí una imagen de hasta 4 MB.');
        return;
      }

      updateData('images', [dataUri]);
    } catch (error: any) {
      console.error('Error picking image:', error);
      Alert.alert('Error', 'No se pudo abrir la galería. Probá de nuevo.');
    }
  };

  // Helper function to get type label in Spanish
  const getTypeLabel = (type: ActionType): string => {
    switch (type) {
      case 'event': return 'evento';
      case 'service': return 'servicio';
      case 'product': return 'producto';
      case 'lodging': return 'alojamiento';
      default: return type;
    }
  };

  const getTypeLabelCapitalized = (type: ActionType): string => {
    switch (type) {
      case 'event': return 'Evento';
      case 'service': return 'Servicio';
      case 'product': return 'Producto';
      case 'lodging': return 'Alojamiento';
      default: return type;
    }
  };

  /**
   * Normaliza una fecha al formato ISO (`YYYY-MM-DD`) que maneja el estado.
   *
   * Antes el estado guardaba `DD/MM/AAAA` y se convertía a mano al guardar,
   * lo que dejaba sin normalizar las fechas de servicio (que el store
   * espera en ISO). Ahora el estado es siempre ISO y la persona ve
   * `DD/MM/AAAA` en pantalla (ver `formatDateAR`).
   */
  const toIsoState = (dateStr: string): string => {
    if (!dateStr) return '';
    return arToIso(dateStr) ?? '';
  };

  // Load existing data when in edit mode
  useEffect(() => {
    if (isEditMode && editItemId && editItemType) {
      console.log('CreateAction: Loading data for edit mode');

      // Strip the type prefix from the ID if present (e.g., "event-123" -> "123")
      let cleanId = editItemId.replace(/^(event-|service-|product-)/, '');

      // Strip the timestamp suffix from expanded recurring event IDs (e.g., "123-1735689600000" -> "123")
      if (cleanId.includes('-')) {
        const parts = cleanId.split('-');
        // Check if the last part is a timestamp (long number)
        const lastPart = parts[parts.length - 1];
        if (lastPart && lastPart.length > 10 && !isNaN(Number(lastPart))) {
          cleanId = parts.slice(0, -1).join('-');
          console.log('CreateAction: Detected expanded recurring event instance, using base ID:', cleanId);
        }
      }

      console.log('CreateAction: Clean ID:', cleanId, 'Original ID:', editItemId);

      let existingItem: any = null;

      // DNR: comparar SIEMPRE como string. El id de la API llega como NÚMERO
      // y el de la ruta (query param) como string -> con `===` nunca encontraba
      // el servicio/producto y el formulario de edición se abría VACÍO.
      const matches = (candidateId: any, wanted: string) =>
        String(candidateId ?? '') === String(wanted ?? '');

      // Find the item based on type
      if (editItemType === 'event') {
        existingItem = events.find((e: any) => matches(e.id, cleanId) || matches(e.id, editItemId));
      } else if (editItemType === 'service') {
        existingItem = services.find((s: any) => matches(s.id, cleanId) || matches(s.id, editItemId));
      } else if (editItemType === 'product') {
        existingItem = products.find((p: any) => matches(p.id, cleanId) || matches(p.id, editItemId));
      } else if (editItemType === 'lodging') {
        existingItem = (lodgings as any[])?.find((l: any) => matches(l.id, cleanId) || matches(l.id, editItemId));
      }

      if (existingItem) {
        console.log('CreateAction: Found existing item:', existingItem);
        console.log('CreateAction: Existing permissions:', existingItem.permissions);

        // Map existing data to ActionData structure
        setActionData({
          type: editItemType as ActionType,
          title: existingItem.title || '',
          description: existingItem.description || '',
          price: existingItem.price?.toString() || '',
          isFree: existingItem.isFree || false,
          isActive: existingItem.isActive !== undefined ? existingItem.isActive : true,
          availableSpots: existingItem.availableSpots?.toString() || '10',
          permissions: existingItem.permissions || [],
          // Event-specific - handle different field naming conventions
          isRecurring: existingItem.isRecurring || (existingItem.recurring !== undefined) || false,
          recurringStartDate: toIsoState(existingItem.recurringStartDate || existingItem.recurring?.startDate || ''),
          recurringEndDate: toIsoState(existingItem.recurringEndDate || existingItem.recurring?.endDate || ''),
          // La API devuelve los días como 0-6 (0 = domingo); el selector usa
          // nombres ('monday', ...).
          recurringDays: Array.isArray(existingItem.daysOfWeek)
            ? existingItem.daysOfWeek
                .map((d: any) => (typeof d === 'number' ? recurringIndexToName(d) : String(d)))
                .filter(Boolean)
            : [],
          eventDate: toIsoState(existingItem.date || existingItem.eventDate || ''),
          eventTime: existingItem.startTime || existingItem.time || existingItem.eventTime || '',
          eventEndTime: existingItem.endTime || '',
          tags: Array.isArray(existingItem.tags) ? existingItem.tags.join(', ') : (existingItem.tags || ''),
          meetingPoint: existingItem.meetingPoint || '',
          includeLocationInEmail: existingItem.includeLocationInEmail !== false,
          // Service-specific
          duration: existingItem.duration?.toString() || '60',
          // Service calendar integration
          //
          // 2026-12-04: el backend guarda `services.schedule` como un ARRAY de
          // slots `{ dayOfWeek: 0-6, startTime, endTime, maxSlots }` (0 =
          // domingo, como `services.schedule.dayOfWeek`). Antes el editor
          // leía `schedule?.daysOfWeek` / `schedule?.timeSlots`, que NO
          // existen en ese shape => al editar un servicio con agenda, los
          // días y los horarios se perdían en silencio (se guardaban vacíos).
          hasSchedule: existingItem.isScheduled || existingItem.hasSchedule || false,
          startDate: toIsoState(existingItem.startDate || ''),
          endDate: toIsoState(existingItem.endDate || ''),
          selectedDays: Array.isArray(existingItem.schedule)
            ? Array.from(
                new Set(
                  existingItem.schedule
                    .map((slot: any) => recurringIndexToName(Number(slot?.dayOfWeek)))
                    .filter(Boolean)
                )
              )
            : (existingItem.schedule?.daysOfWeek || existingItem.selectedDays || []),
          timeSlots: Array.isArray(existingItem.schedule)
            ? Array.from(
                new Set(
                  existingItem.schedule
                    .map((slot: any) =>
                      slot?.startTime
                        ? `${slot.startTime}-${slot.endTime || slot.startTime}`
                        : ''
                    )
                    .filter(Boolean)
                )
              )
            : (existingItem.schedule?.timeSlots || existingItem.timeSlots || []),
          // Lodging-specific
          lodgingType: existingItem.type || '',
          maxGuests: existingItem.maxGuests?.toString() || '4',
          amenities: existingItem.amenities || [],
          // Los eventos traen la foto en `image` (string), no en `images`
          // (array, es de productos/alojamientos). Sin este fallback, editar
          // un evento mostraba el campo de foto VACÍO aunque tuviera foto
          // (2026-12-06: se unificó la edición del calendario con este flow).
          images:
            existingItem.images ||
            (existingItem.image ? [existingItem.image] : []),
          // Common
          category: existingItem.category || '',
          location: existingItem.location || '',
          isOnline: existingItem.isOnline || false,
          maxParticipants: existingItem.maxParticipants?.toString() || '10',
        });

        console.log('CreateAction: Data loaded successfully, permissions:', existingItem.permissions);
      } else {
        console.warn('CreateAction: Item not found in store');
      }
    }
  }, [isEditMode, editItemId, editItemType, events, services, products, lodgings]);

  const nextStep = () => {
    if (validateCurrentStep()) {
      setCurrentStep(prev => Math.min(prev + 1, totalSteps));
    }
  };

  const prevStep = () => {
    setCurrentStep(prev => Math.max(prev - 1, 1));
  };

  const validateCurrentStep = () => {
    switch (currentStep) {
      case 1: // Type selection
        return actionData.type === 'event' || actionData.type === 'service' || actionData.type === 'product' || actionData.type === 'lodging';
      case 2: // Basic info
        if (!actionData.title.trim()) {
          Alert.alert('Error', 'El título es requerido');
          return false;
        }
        return true;
      case 3: // Specific details
        if (actionData.type === 'event') {
          if (actionData.isRecurring) {
            // Validation for recurring events
            if (!actionData.recurringStartDate) {
              Alert.alert('Error', 'La fecha de inicio es requerida');
              return false;
            }
            if (!actionData.recurringEndDate) {
              Alert.alert('Error', 'La fecha de fin es requerida');
              return false;
            }
            if (actionData.recurringDays.length === 0) {
              Alert.alert('Error', 'Debe seleccionar al menos un día de la semana');
              return false;
            }
            if (!actionData.eventTime) {
              Alert.alert('Error', 'La hora de inicio es requerida (formato: HH:MM)');
              return false;
            }
            if (!actionData.eventEndTime) {
              Alert.alert('Error', 'La hora de fin es requerida (formato: HH:MM)');
              return false;
            }
          } else {
            // Validation for one-time events
            if (!actionData.eventDate) {
              Alert.alert('Error', 'La fecha del evento es requerida');
              return false;
            }
            if (!actionData.eventTime) {
              Alert.alert('Error', 'La hora del evento es requerida (formato: HH:MM)');
              return false;
            }
          }
        }

        if (actionData.type === 'service' && actionData.hasSchedule) {
          if (!actionData.startDate) {
            Alert.alert('Error', 'La fecha de inicio del servicio es requerida');
            return false;
          }
          if (!actionData.endDate) {
            Alert.alert('Error', 'La fecha de fin del servicio es requerida');
            return false;
          }
          if (actionData.selectedDays.length === 0) {
            Alert.alert('Error', 'Debe seleccionar al menos un día disponible');
            return false;
          }
          if (actionData.timeSlots.length === 0) {
            Alert.alert('Error', 'Debe agregar al menos un horario disponible');
            return false;
          }
        }

        if (actionData.type === 'lodging') {
          if (!actionData.lodgingType) {
            Alert.alert('Error', 'El tipo de alojamiento es requerido');
            return false;
          }
          if (!actionData.maxGuests || parseInt(actionData.maxGuests) < 1) {
            Alert.alert('Error', 'El número de huéspedes debe ser al menos 1');
            return false;
          }
        }

        if (!actionData.category) {
          Alert.alert('Error', 'La categoría es requerida');
          return false;
        }
        return true;
      default:
        return true;
    }
  };

  const handleSubmit = async () => {
    if (!currentUser) {
      Alert.alert('Error', 'Debes estar iniciado sesión para realizar esta acción');
      return;
    }
    
    try {
      if (!currentUser) {
        Alert.alert('Error', 'Usuario no encontrado');
        return;
      }

      console.log('🚀 Create Action: Submitting:', actionData);

      if (actionData.type === 'event') {
        const timeRegex = /^\d{2}:\d{2}$/;

        if (actionData.isRecurring) {
          // Validate recurring event dates
          if (!isValidDate(actionData.recurringStartDate)) {
            Alert.alert('Error', 'Elegí una fecha de inicio válida en el calendario');
            return;
          }
          if (!isValidDate(actionData.recurringEndDate)) {
            Alert.alert('Error', 'Elegí una fecha de fin válida en el calendario');
            return;
          }
          if (!timeRegex.test(actionData.eventTime)) {
            Alert.alert('Error', 'Formato de hora de inicio incorrecto. Use HH:MM');
            return;
          }
          if (!timeRegex.test(actionData.eventEndTime)) {
            Alert.alert('Error', 'Formato de hora de fin incorrecto. Use HH:MM');
            return;
          }
        } else {
          // Validate one-time event date and time
          if (!isValidDate(actionData.eventDate)) {
            Alert.alert('Error', 'Elegí una fecha válida en el calendario');
            return;
          }
          if (!timeRegex.test(actionData.eventTime)) {
            Alert.alert('Error', 'Formato de hora incorrecto. Use HH:MM');
            return;
          }
        }

        // La fecha ya está en ISO: el calendario no deja escribir un formato
        // ambiguo, así que no hace falta convertir nada.
        const normalizedDate = actionData.isRecurring
          ? actionData.recurringStartDate
          : actionData.eventDate;

        // Map category
        // (2026-12-04: se tipa como `ServiceCategory` para que el objeto
        // que se manda a `addEvent`/`updateEvent` sea válido. Antes el mapa
        // era `{ [key: string]: string }` y el `category` salía como `string`
        // => error de tipos en el store.)
        const categoryMap: Record<string, ServiceCategory> = {
          'talleres': 'yoga',
          'ceremonias': 'spiritual-guidance',
          'retiros': 'meditation',
          'clases-grupales': 'yoga',
          'conferencias': 'coaching'
        };

        // Si `category` NO es un chip del paso 1 (p. ej. al editar un evento
        // que ya tenía `meditation`/`yoga` guardado), se manda TAL CUAL:
        // antes caía en el fallback `'meditation'` y editar un evento
        // cambiaba su categoría en silencio (2026-12-06).
        const mappedCategory = categoryMap[actionData.category] || actionData.category || 'meditation';

        const calendarEvent = {
          providerId: currentUser.id,
          title: actionData.title.trim(),
          description: actionData.description.trim(),
          category: mappedCategory,
          date: normalizedDate,
          startTime: actionData.eventTime,
          endTime: actionData.eventEndTime || calculateEndTime(actionData.eventTime, parseInt(actionData.duration) || 60),
          location: actionData.location || 'Por definir',
          isOnline: actionData.isOnline,
          maxParticipants: parseInt(actionData.maxParticipants) || 10,
          price: actionData.isFree ? 0 : (parseFloat(actionData.price) || 0),
          // Etiquetas: texto separado por comas -> array.
          tags: actionData.tags
            .split(',')
            .map((t) => t.trim())
            .filter((t) => t.length > 0),
          // Punto de encuentro y si la ubicación va en el email de confirmación.
          meetingPoint: actionData.meetingPoint.trim() || undefined,
          includeLocationInEmail: actionData.includeLocationInEmail,
          // La foto va como data-URI en `image` (una sola por evento).
          ...(actionData.images.length > 0 && actionData.images[0]
            ? { image: actionData.images[0] }
            : {}),
          // RECURRENCIA (2026-12-04): antes estos campos se mandaban y la base
          // no los tenía => se perdían en silencio. Ahora el backend
          // materializa la serie (una fila por fecha).
          isRecurring: actionData.isRecurring,
          recurringStartDate: actionData.isRecurring ? actionData.recurringStartDate : undefined,
          recurringEndDate: actionData.isRecurring ? actionData.recurringEndDate : undefined,
          // Días en la convención del backend: 0 = domingo ... 6 = sábado.
          daysOfWeek: actionData.isRecurring
            ? actionData.recurringDays
                .map((day) => recurringDayToIndex(day))
                .filter((index) => index >= 0)
            : undefined,
        };

        console.log('📅 Create Action: Event data:', calendarEvent);

        if (isEditMode && editItemId) {
          // Strip prefix and timestamp suffix from ID if present
          let cleanId = editItemId.replace(/^(event-|service-|product-)/, '');
          if (cleanId.includes('-')) {
            const parts = cleanId.split('-');
            const lastPart = parts[parts.length - 1];
            if (lastPart && lastPart.length > 10 && !isNaN(Number(lastPart))) {
              cleanId = parts.slice(0, -1).join('-');
            }
          }
          console.log('📅 Create Action: Updating existing event:', cleanId);
          await updateEvent(cleanId, calendarEvent);
          console.log('✅ Create Action: Event updated successfully');
        } else {
          console.log('📅 Create Action: Adding new event');
          await addEvent(calendarEvent);
          console.log('✅ Create Action: Event created successfully');
        }

        Alert.alert(
          isEditMode ? 'Evento Actualizado' : 'Evento Creado',
          `Tu evento "${actionData.title}" ha sido ${isEditMode ? 'actualizado' : 'creado'} exitosamente y aparecerá en tu calendario y tablero.`,
          [
            { text: 'Ver Calendario', onPress: () => router.push('/calendar') },
            { text: 'Ver Mi Tablero', onPress: () => router.push('/mi-tablero') },
            { text: 'OK', onPress: () => router.back() }
          ]
        );
      } else if (actionData.type === 'service') {
        // Validate service-specific fields
        if (!actionData.isFree && (!actionData.price || parseFloat(actionData.price) <= 0)) {
          Alert.alert('Error', 'Debe especificar un precio válido para el servicio o activar "Sin Precio"');
          return;
        }

        if (!actionData.duration || parseInt(actionData.duration) <= 0) {
          Alert.alert('Error', 'Debe especificar una duración válida para el servicio');
          return;
        }

        // Map category for services
        const categoryMap: { [key: string]: string } = {
          'talleres': 'taller',
          'ceremonias': 'ceremonia',
          'retiros': 'retiro',
          'clases-grupales': 'clase',
          'conferencias': 'conferencia',
          'consultorias': 'consultoria',
          'terapias': 'terapia',
          'coaching': 'coaching'
        };

        // Build schedule if enabled
        let serviceSchedule = undefined;
        if (actionData.hasSchedule) {
          serviceSchedule = actionData.selectedDays.map(day => {
            const dayIndex = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(day);
            return actionData.timeSlots.map(slot => {
              const parts = slot.split('-');
              const startTime = parts[0] || '09:00';
              const endTime = parts[1] || calculateEndTime(startTime, parseInt(actionData.duration) || 60);
              
              return {
                dayOfWeek: dayIndex,
                startTime,
                endTime,
                maxSlots: 1 // Default to 1 slot per time period
              };
            });
          }).flat();
        }

        const price = actionData.isFree ? 0 : (parseFloat(actionData.price) || 0);
        const duration = parseInt(actionData.duration) || 60;
        const maxParticipants = parseInt(actionData.maxParticipants) || 10;
        const availableSpots = parseInt(actionData.availableSpots) || maxParticipants;

        const serviceData = {
          providerId: String(currentUser.id),
          title: actionData.title.trim(),
          description: actionData.description.trim(),
          category: categoryMap[actionData.category] || 'otros',
          price,
          duration,
          isOnline: actionData.isOnline,
          location: actionData.location || 'Por definir',
          tags: [],
          isScheduled: actionData.hasSchedule,
          startDate: actionData.hasSchedule ? actionData.startDate : undefined,
          endDate: actionData.hasSchedule ? actionData.endDate : undefined,
          schedule: serviceSchedule,
          permissions: actionData.permissions,
          isActive: actionData.isActive,
          maxParticipants,
          availableSpots
        };

        console.log('📋 Create Action: Service data with permissions:', serviceData);

        if (isEditMode && editItemId) {
          // Strip prefix and timestamp suffix from ID if present
          let cleanId = editItemId.replace(/^(event-|service-|product-)/, '');
          if (cleanId.includes('-')) {
            const parts = cleanId.split('-');
            const lastPart = parts[parts.length - 1];
            if (lastPart && lastPart.length > 10 && !isNaN(Number(lastPart))) {
              cleanId = parts.slice(0, -1).join('-');
            }
          }
          console.log('📋 Create Action: Updating existing service:', cleanId);
          await updateService(cleanId, serviceData);
          console.log('✅ Create Action: Service updated successfully');
        } else {
          console.log('📋 Create Action: Adding new service');
          await addService(serviceData);
          console.log('✅ Create Action: Service created successfully');
        }

        const scheduleMessage = actionData.hasSchedule
          ? `\n\n🗓️ Horarios configurados:\n• Días: ${actionData.selectedDays.join(', ')}\n• Horarios: ${actionData.timeSlots.join(', ')}\n• Período: ${formatDateAR(actionData.startDate)} - ${formatDateAR(actionData.endDate)}`
          : '';

        Alert.alert(
          isEditMode ? 'Servicio Actualizado' : 'Servicio Creado',
          `Tu servicio "${actionData.title}" ha sido ${isEditMode ? 'actualizado' : 'creado'} exitosamente y aparecerá en tu tablero.${scheduleMessage}`,
          [
            { text: 'Ver Mi Tablero', onPress: () => router.push('/mi-tablero') },
            { text: 'OK', onPress: () => router.back() }
          ]
        );
      } else if (actionData.type === 'product') {
        // For products
        if (!actionData.isFree && (!actionData.price || parseFloat(actionData.price) <= 0)) {
          Alert.alert('Error', 'Debe especificar un precio válido para el producto o activar "Sin Precio"');
          return;
        }

        // Map category for products
        const categoryMap: { [key: string]: string } = {
          'artesanias': 'artesania',
          'libros': 'libro',
          'cursos': 'curso',
          'accesorios': 'accesorio',
          'decoracion': 'decoracion',
          'arte': 'arte',
          'otros': 'otros'
        };

        const productData = {
          providerId: String(currentUser.id),
          title: actionData.title.trim(),
          description: actionData.description.trim(),
          category: categoryMap[actionData.category] || 'otros',
          price: actionData.isFree ? 0 : (parseFloat(actionData.price) || 0),
          tags: [],
          // `products.images` es un array JSON; la foto elegida va en [0].
          images: actionData.images,
          isDigital: actionData.isOnline,
          // 2026-12-04: `products` NO tiene columnas `permissions` ni
          // `is_active` (sí `in_stock`). Antes se mandaban dos campos que se
          // perdían en silencio. Ahora se manda el que existe de verdad.
          inStock: actionData.isActive,
        };

        console.log('🛍️ Create Action: Product data:', productData);

        if (isEditMode && editItemId) {
          // Strip prefix and timestamp suffix from ID if present
          let cleanId = editItemId.replace(/^(event-|service-|product-)/, '');
          if (cleanId.includes('-')) {
            const parts = cleanId.split('-');
            const lastPart = parts[parts.length - 1];
            if (lastPart && lastPart.length > 10 && !isNaN(Number(lastPart))) {
              cleanId = parts.slice(0, -1).join('-');
            }
          }
          console.log('🛍️ Create Action: Updating existing product:', cleanId);
          await updateProduct(cleanId, productData);
          console.log('✅ Create Action: Product updated successfully');
        } else {
          console.log('🛍️ Create Action: Adding new product');
          await addProduct(productData);
          console.log('✅ Create Action: Product created successfully');
        }

        Alert.alert(
          isEditMode ? 'Producto Actualizado' : 'Producto Creado',
          `Tu producto "${actionData.title}" ha sido ${isEditMode ? 'actualizado' : 'creado'} exitosamente y aparecerá en tu tablero.`,
          [
            { text: 'Ver Mi Tablero', onPress: () => router.push('/mi-tablero') },
            { text: 'OK', onPress: () => router.back() }
          ]
        );
      } else if (actionData.type === 'lodging') {
        // For lodging
        if (!actionData.isFree && (!actionData.price || parseFloat(actionData.price) <= 0)) {
          Alert.alert('Error', 'Debe especificar un precio por noche válido o activar "Sin Precio"');
          return;
        }

        const lodgingData = {
          hostId: String(currentUser.id),
          host: currentUser,
          title: actionData.title.trim(),
          description: actionData.description.trim(),
          type: actionData.lodgingType as any, // retreat-center, healing-space, etc.
          pricePerNight: actionData.isFree ? 0 : (parseFloat(actionData.price) || 0),
          images: actionData.images.length > 0 ? actionData.images : [], // No fallback image
          location: actionData.location || 'Por definir',
          amenities: actionData.amenities,
          maxGuests: parseInt(actionData.maxGuests) || 4,
          rating: 0, // New listings start with 0 rating
          reviewCount: 0,
          availableDates: [], // Can be added later
        };

        console.log('🏡 Create Action: Lodging data:', lodgingData);

        if (isEditMode && editItemId) {
          let cleanId = editItemId.replace(/^(event-|service-|product-|lodging-)/, '');
          console.log('🏡 Create Action: Updating existing lodging:', cleanId);
          await updateLodging(cleanId, lodgingData);
          console.log('✅ Create Action: Lodging updated successfully');
        } else {
          console.log('🏡 Create Action: Adding new lodging');
          await addLodging(lodgingData);
          console.log('✅ Create Action: Lodging created successfully');
        }

        Alert.alert(
          isEditMode ? 'Alojamiento Actualizado' : 'Alojamiento Creado',
          `Tu alojamiento "${actionData.title}" ha sido ${isEditMode ? 'actualizado' : 'creado'} exitosamente y aparecerá en descubrir.`,
          [
            { text: 'Ver Descubrir', onPress: () => router.push('/(tabs)/discover') },
            { text: 'OK', onPress: () => router.back() }
          ]
        );
      }
    } catch (error: any) {
      console.error('Create Action: Error:', error);
      // DNR: NO tragarse el error. El mensaje genérico escondía la causa real
      // (p.ej. "column \"rating\" of relation \"services\" does not exist").
      // Ahora mostramos el mensaje del backend para poder diagnosticarlo.
      const detail =
        typeof error?.message === 'string' && error.message.trim()
          ? error.message.trim()
          : '';
      Alert.alert(
        'Error',
        detail
          ? `Hubo un problema al crear la acción: ${detail}`
          : 'Hubo un problema al crear la acción. Inténtalo de nuevo.'
      );
    }
  };

  /**
   * Quita el prefijo de tipo y el sufijo de timestamp del id de ruta.
   * ("event-123" -> "123", "123-1735689600000" -> "123").
   */
  const getCleanId = (rawId: string): string => {
    let cleanId = rawId.replace(/^(event-|service-|product-|lodging-)/, '');
    if (cleanId.includes('-')) {
      const parts = cleanId.split('-');
      const lastPart = parts[parts.length - 1];
      if (lastPart && lastPart.length > 10 && !isNaN(Number(lastPart))) {
        cleanId = parts.slice(0, -1).join('-');
      }
    }
    return cleanId;
  };

  /**
   * ELIMINAR desde el editor (2026-12-04).
   *
   * Antes el editor (`create-action`) sólo permitía guardar: no había forma
   * de borrar desde ahí, y Mati reportó que "no lo deja borrar" desde el
   * editor del tablero. Ahora hay un botón "Eliminar" en el paso de revisión,
   * con confirmación.
   *
   * Para un evento recurrente se borra TODA la serie (lo hace el backend:
   * `DELETE FROM events WHERE id = $1 OR parent_event_id = $1`).
   */
  const handleDeleteItem = () => {
    if (!isEditMode || !editItemId) return;

    const type = actionData.type;
    const cleanId = getCleanId(editItemId);
    const label =
      type === 'event' ? 'evento' : type === 'service' ? 'servicio' : type === 'product' ? 'producto' : 'alojamiento';

    Alert.alert(
      `Eliminar ${label}`,
      `¿Seguro que querés eliminar "${actionData.title}"? Esta acción no se puede deshacer.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Eliminar',
          style: 'destructive',
          onPress: async () => {
            try {
              if (type === 'event') {
                await deleteEvent(cleanId);
              } else if (type === 'service') {
                await deleteService(cleanId);
              } else if (type === 'product') {
                await deleteProduct(cleanId);
              } else {
                await deleteLodging(cleanId);
              }
              Alert.alert('Eliminado', `"${actionData.title}" se eliminó.`, [
                { text: 'OK', onPress: () => router.back() },
              ]);
            } catch (error: any) {
              const detail =
                typeof error?.message === 'string' && error.message.trim()
                  ? error.message.trim()
                  : '';
              Alert.alert(
                'Error',
                detail
                  ? `No se pudo eliminar: ${detail}`
                  : 'No se pudo eliminar. Inténtalo de nuevo.'
              );
            }
          },
        },
      ]
    );
  };

  const calculateEndTime = (startTime: string, durationMinutes: number) => {
    try {
      if (!startTime || !startTime.includes(':')) return '10:00';
      const [hours, minutes] = startTime.split(':').map(Number);
      if (isNaN(hours) || isNaN(minutes)) return '10:00';
      
      const startDate = new Date();
      startDate.setHours(hours, minutes, 0, 0);
      const endDate = new Date(startDate.getTime() + durationMinutes * 60000);
      return `${endDate.getHours().toString().padStart(2, '0')}:${endDate.getMinutes().toString().padStart(2, '0')}`;
    } catch (e) {
      return '10:00';
    }
  };

  const renderProgressBar = () => (
    <View style={styles.progressContainer}>
      <View style={styles.progressBar}>
        {Array.from({ length: totalSteps }, (_, index) => (
          <View
            key={index}
            style={[
              styles.progressStep,
              index + 1 <= currentStep && styles.progressStepActive
            ]}
          />
        ))}
      </View>
      <Text style={styles.progressText}>
        Paso {currentStep} de {totalSteps}
      </Text>
    </View>
  );

  const renderTypeSelection = () => (
    <View style={styles.stepContainer}>
      <Text style={styles.stepTitle}>¿Qué quieres crear?</Text>
      <Text style={styles.stepSubtitle}>Elige el tipo de acción que deseas compartir</Text>

      {/* Replace ACTION_TYPES mapping with static options or remove if not needed */}
      <View style={styles.typeGrid}>
        {/* Example static buttons for 'event', 'service', 'product', 'lodging' */}
        <TouchableOpacity
          style={[styles.typeCard, actionData.type === 'event' && styles.typeCardSelected]}
          onPress={() => updateData('type', 'event')}
        >
          <View style={styles.typeCardContent}>
            <Text style={[styles.typeCardTitle, actionData.type === 'event' && styles.typeCardTitleSelected]}>🎉 Evento</Text>
            <Text style={[styles.typeCardSubtitle, actionData.type === 'event' && styles.typeCardSubtitleSelected]}>
              Talleres, ceremonias
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.typeCard, actionData.type === 'service' && styles.typeCardSelected]}
          onPress={() => updateData('type', 'service')}
        >
          <View style={styles.typeCardContent}>
            <Text style={[styles.typeCardTitle, actionData.type === 'service' && styles.typeCardTitleSelected]}>✨ Servicio</Text>
            <Text style={[styles.typeCardSubtitle, actionData.type === 'service' && styles.typeCardSubtitleSelected]}>
              Consultas, sesiones
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.typeCard, actionData.type === 'product' && styles.typeCardSelected]}
          onPress={() => updateData('type', 'product')}
        >
          <View style={styles.typeCardContent}>
            <Text style={[styles.typeCardTitle, actionData.type === 'product' && styles.typeCardTitleSelected]}>🛍️ Producto</Text>
            <Text style={[styles.typeCardSubtitle, actionData.type === 'product' && styles.typeCardSubtitleSelected]}>
              Artículos, mercancía
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.typeCard, actionData.type === 'lodging' && styles.typeCardSelected]}
          onPress={() => updateData('type', 'lodging')}
        >
          <View style={styles.typeCardContent}>
            <Text style={[styles.typeCardTitle, actionData.type === 'lodging' && styles.typeCardTitleSelected]}>🏡 Alojamiento</Text>
            <Text style={[styles.typeCardSubtitle, actionData.type === 'lodging' && styles.typeCardSubtitleSelected]}>
              Retiros, hospedaje
            </Text>
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderBasicInfo = () => (
    <View style={styles.stepContainer}>
      <Text style={styles.stepTitle}>Información básica</Text>
      <Text style={styles.stepSubtitle}>
        Cuéntanos sobre tu {getTypeLabel(actionData.type)}
      </Text>

      <View style={styles.formGroup}>
        <Text style={styles.label}>
          Título <Text style={styles.required}>*</Text>
        </Text>
        <TextInput
          style={styles.input}
          placeholder="Nombre de tu acción..."
          value={actionData.title}
          onChangeText={(text: string) => updateData('title', text)}
          maxLength={100}
        />
        <Text style={styles.inputHelper}>
          {actionData.title.length}/100 caracteres
        </Text>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>Descripción</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          placeholder="Describe tu acción..."
          value={actionData.description}
          onChangeText={(text: string) => updateData('description', text)}
          multiline
          numberOfLines={4}
          maxLength={300}
        />
        <Text style={styles.inputHelper}>
          {actionData.description.length}/300 caracteres
        </Text>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>Foto</Text>
        <Text style={styles.inputHelper}>
          Es lo primero que se ve en la app y en la web del club.
        </Text>
        {actionData.images.length > 0 && actionData.images[0] ? (
          <View style={styles.imagePreviewWrap}>
            <Image source={{ uri: actionData.images[0] }} style={styles.imagePreview} resizeMode="cover" />
            <View style={styles.imagePreviewActions}>
              <TouchableOpacity style={styles.imageButton} onPress={pickImage}>
                <Text style={styles.imageButtonText}>Cambiar foto</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.imageButton, styles.imageButtonDanger]}
                onPress={() => updateData('images', [])}
              >
                <Text style={[styles.imageButtonText, styles.imageButtonTextDanger]}>Quitar</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity style={styles.imagePickerButton} onPress={pickImage}>
            <ImageIcon size={22} color={Colors.clay} />
            <Text style={styles.imagePickerText}>Elegir una foto</Text>
          </TouchableOpacity>
        )}
      </View>
      <View style={styles.formGroup}>
        <Text style={styles.label}>Precio</Text>
        <View style={styles.inputWithIcon}>
          <DollarSign size={20} color={Colors.textLight} />
          <TextInput
            style={[styles.inputWithPadding, actionData.isFree && styles.inputDisabled]}
            placeholder={actionData.isFree ? "Gratuito" : "0.00"}
            value={actionData.isFree ? "0" : actionData.price}
            onChangeText={(text: string) => !actionData.isFree && updateData('price', text)}
            keyboardType="numeric"
            editable={!actionData.isFree}
          />
          <Text style={styles.inputSuffix}>ARS</Text>
        </View>
        {/* Calculadora de comisiones (2026-12-04, pedido de Mati): muestra
            de entrada cuánto queda después de la comisión de la app (2%) y
            de Mercado Pago (4%), y de qué deviene cada una. */}
        <CommissionBreakdown price={actionData.price} isFree={actionData.isFree} />
        <View style={styles.switchRow}>
          <View style={styles.switchInfo}>
            <Text style={styles.switchLabel}>Sin Precio (Gratuito)</Text>
            <Text style={styles.switchSubtext}>Hacer este {actionData.type} completamente gratuito</Text>
          </View>
          <Switch
            value={actionData.isFree}
            onValueChange={(value: boolean) => {
              updateData('isFree', value);
              if (value) {
                updateData('price', '0');
              }
            }}
            trackColor={{ false: Colors.border, true: Colors.primary }}
            thumbColor={actionData.isFree ? Colors.white : Colors.textLight}
          />
        </View>
        <Text style={styles.inputHelper}>
          Formato: 25.00 (usa punto decimal)
        </Text>
      </View>
    </View>
  );

  const renderSpecificDetails = () => (
    <View style={styles.stepContainer}>
      <Text style={styles.stepTitle}>Detalles específicos</Text>
      <Text style={styles.stepSubtitle}>
        Información adicional para tu {getTypeLabel(actionData.type)}
      </Text>

      {actionData.type === 'event' && (
        <>
          {/* Recurring Event Toggle */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>¿Es este un evento recurrente?</Text>
            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>Evento recurrente</Text>
              <Switch
                value={actionData.isRecurring}
                onValueChange={(value) => updateData('isRecurring', value)}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={actionData.isRecurring ? Colors.white : Colors.textLight}
              />
            </View>
            <Text style={styles.inputHelper}>
              {actionData.isRecurring
                ? 'Este evento ocurrirá múltiples veces en el rango de fechas seleccionado'
                : 'Este evento ocurrirá solo una vez'}
            </Text>
          </View>

          {/* If recurring, show date inputs for start/end */}
          {actionData.isRecurring ? (
            <>
              <View style={styles.formRow}>
                <View style={styles.formGroupHalf}>
                  <DateField
                    label="Fecha de inicio *"
                    value={actionData.recurringStartDate}
                    onChange={(text) => updateData('recurringStartDate', text)}
                    helper="Tocá y elegí el día en el calendario."
                  />
                </View>
                <View style={styles.formGroupHalf}>
                  <DateField
                    label="Fecha de fin *"
                    value={actionData.recurringEndDate}
                    onChange={(text) => updateData('recurringEndDate', text)}
                    helper="Tocá y elegí el día en el calendario."
                  />
                </View>
              </View>

              {/* Day selection for recurring events */}
              <View style={styles.formGroup}>
                <Text style={styles.label}>Días de la semana <Text style={styles.required}>*</Text></Text>
                <Text style={styles.inputHelper}>Selecciona los días en que ocurre el evento</Text>
                <View style={styles.daysGrid}>
                  {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((day, index) => {
                    const dayValue = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'][index];
                    const isSelected = actionData.recurringDays.includes(dayValue);
                    return (
                      <TouchableOpacity
                        key={day}
                        style={[styles.dayChip, isSelected && styles.dayChipSelected]}
                        onPress={() => {
                          const newDays = isSelected
                            ? actionData.recurringDays.filter(d => d !== dayValue)
                            : [...actionData.recurringDays, dayValue];
                          updateData('recurringDays', newDays);
                        }}
                      >
                        <Text style={[styles.dayLabel, isSelected && styles.dayLabelSelected]}>
                          {day}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Time inputs for recurring events.
                  2026-12-04: la hora NO se tipea más. Se elige con un
                  selector táctil (`TimeField`), igual que la fecha
                  (`DateField`): no se puede escribir `25:00` ni `10:00-2:00`
                  y el error se ve al instante, no recién al final. */}
              <View style={styles.formRow}>
                <View style={styles.formGroupHalf}>
                  <TimeField
                    label="Hora de inicio *"
                    value={actionData.eventTime}
                    onChange={setEventStartTime}
                    helper="Tocá y elegí la hora."
                  />
                </View>
                <View style={styles.formGroupHalf}>
                  <TimeField
                    label="Hora de fin *"
                    value={actionData.eventEndTime}
                    onChange={(text: string) => updateData('eventEndTime', text)}
                    helper={eventTimeError ?? undefined}
                    error={eventTimeError ?? undefined}
                    minTime={actionData.eventTime || undefined}
                  />
                </View>
              </View>
            </>
          ) : (
            <View style={styles.formRow}>
              <View style={styles.formGroupHalf}>
                <DateField
                  label="Fecha *"
                  value={actionData.eventDate}
                  onChange={(text) => updateData('eventDate', text)}
                  helper="Tocá y elegí el día en el calendario."
                />
              </View>
              <View style={styles.formGroupHalf}>
                <TimeField
                  label="Hora *"
                  value={actionData.eventTime}
                  onChange={setEventStartTime}
                  helper="Tocá y elegí la hora."
                />
              </View>
            </View>
          )}

          {/* Etiquetas, punto de encuentro y ubicación en el email.
              Portados de `add-event` (2026-12-04), que se eliminó al unificar
              los flows: estos 3 campos SÍ se guardan en la base. */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Etiquetas</Text>
            <TextInput
              style={styles.inputWithPadding}
              placeholder="relajación, principiantes, meditación"
              value={actionData.tags}
              onChangeText={(text: string) => updateData('tags', text)}
            />
            <Text style={styles.inputHelper}>Separadas por coma. Se usan para encontrar tu evento.</Text>
          </View>

          <View style={styles.formGroup}>
            <Text style={styles.label}>Punto de encuentro</Text>
            <TextInput
              style={styles.inputWithPadding}
              placeholder="Cómo reconocer el lugar de encuentro"
              value={actionData.meetingPoint}
              onChangeText={(text: string) => updateData('meetingPoint', text)}
            />
            <Text style={styles.inputHelper}>Se muestra en el email de confirmación.</Text>
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchInfo}>
              <Text style={styles.switchLabel}>Incluir la ubicación en el email</Text>
              <Text style={styles.switchSubtext}>
                Si lo apagás, el mail muestra sólo el punto de encuentro
              </Text>
            </View>
            <Switch
              value={actionData.includeLocationInEmail}
              onValueChange={(value: boolean) => updateData('includeLocationInEmail', value)}
              trackColor={{ false: Colors.border, true: Colors.primary }}
              thumbColor={actionData.includeLocationInEmail ? Colors.white : Colors.textLight}
            />
          </View>
        </>
      )}

      {actionData.type === 'service' && (
        <>
          <View style={styles.formGroup}>
            <Text style={styles.label}>Duración</Text>
            <View style={styles.inputWithIcon}>
              <Clock size={20} color={Colors.textLight} />
              <TextInput
                style={styles.inputWithPadding}
                placeholder="60"
                value={actionData.duration}
                onChangeText={(text) => updateData('duration', text)}
                keyboardType="numeric"
              />
              <Text style={styles.inputSuffix}>min</Text>
            </View>
            <Text style={styles.inputHelper}>
              Duración en minutos (ejemplo: 60, 90, 120)
            </Text>
          </View>

          {/* Calendar Integration Toggle */}
          <View style={styles.formGroup}>
            <View style={styles.switchRow}>
              <View style={styles.switchInfo}>
                <CalendarIcon size={20} color={Colors.textLight} />
                <View>
                  <Text style={styles.switchLabel}>Integrar con calendario</Text>
                  <Text style={styles.switchSubtext}>Permite reservas por horarios específicos</Text>
                </View>
              </View>
              <Switch
                value={actionData.hasSchedule}
                onValueChange={(value) => updateData('hasSchedule', value)}
                trackColor={{ false: Colors.border, true: Colors.primary }}
                thumbColor={actionData.hasSchedule ? Colors.white : Colors.textLight}
              />
            </View>
          </View>

          {/* Schedule Configuration (only if enabled) */}
          {actionData.hasSchedule && (
            <View style={styles.scheduleSection}>
              <Text style={styles.sectionTitle}>📅 Configuración de Horarios</Text>
              {/* Date Range with text inputs */}
              <View style={styles.formRow}>
                <View style={styles.formGroupHalf}>
                  <DateField
                    label="Fecha inicio *"
                    value={actionData.startDate}
                    onChange={(text) => updateData('startDate', text)}
                    helper="Tocá y elegí el día en el calendario."
                  />
                </View>
                <View style={styles.formGroupHalf}>
                  <DateField
                    label="Fecha fin *"
                    value={actionData.endDate}
                    onChange={(text) => updateData('endDate', text)}
                    helper="Tocá y elegí el día en el calendario."
                  />
                </View>
              </View>
              {/* Days Selection */}
              <View style={styles.formGroup}>
                <Text style={styles.label}>
                  Días disponibles <Text style={styles.required}>*</Text>
                </Text>
                <View style={styles.daysGrid}>
                  {[
                    { id: 'monday', label: 'Lun', fullName: 'Lunes' },
                    { id: 'tuesday', label: 'Mar', fullName: 'Martes' },
                    { id: 'wednesday', label: 'Mié', fullName: 'Miércoles' },
                    { id: 'thursday', label: 'Jue', fullName: 'Jueves' },
                    { id: 'friday', label: 'Vie', fullName: 'Viernes' },
                    { id: 'saturday', label: 'Sáb', fullName: 'Sábado' },
                    { id: 'sunday', label: 'Dom', fullName: 'Domingo' }
                  ].map((day) => (
                    <TouchableOpacity
                      key={day.id}
                      style={[styles.dayChip, actionData.selectedDays.includes(day.id) && styles.dayChipSelected]}
                      onPress={() => {
                        const selectedDays = actionData.selectedDays.includes(day.id)
                          ? actionData.selectedDays.filter(d => d !== day.id)
                          : [...actionData.selectedDays, day.id];
                        updateData('selectedDays', selectedDays);
                      }}
                    >
                      <Text style={[styles.dayLabel, actionData.selectedDays.includes(day.id) && styles.dayLabelSelected]}>
                        {day.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.inputHelper}>
                  Selecciona los días de la semana cuando ofreces el servicio
                </Text>
              </View>

              {/* Time Slots */}
              <View style={styles.formGroup}>
                <Text style={styles.label}>
                  Horarios disponibles <Text style={styles.required}>*</Text>
                </Text>
                <View style={styles.timeSlotsContainer}>
                  {actionData.timeSlots.map((slot, index) => (
                    <View key={index} style={styles.timeSlotRow}>
                      <Text style={styles.timeSlotText}>{slot}</Text>
                      <TouchableOpacity
                        style={styles.removeSlotButton}
                        onPress={() => {
                          const timeSlots = actionData.timeSlots.filter((_, i) => i !== index);
                          updateData('timeSlots', timeSlots);
                        }}
                      >
                        <Text style={styles.removeSlotText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                  <TouchableOpacity
                    style={styles.addSlotButton}
                    onPress={() => {
                      setIsTimeSlotModalVisible(true);
                    }}
                  >
                    <Plus size={16} color={Colors.primary} />
                    <Text style={styles.addSlotText}>Agregar horario</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.inputHelper}>
                  Elegí la hora de inicio y de fin con el selector. Cada horario es un slot reservable.
                </Text>
              </View>
            </View>
          )}
        </>
      )}

      {/* Lodging-specific fields */}
      {actionData.type === 'lodging' && (
        <>
          <View style={styles.formGroup}>
            <Text style={styles.label}>
              Tipo de Alojamiento <Text style={styles.required}>*</Text>
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>
              {CATEGORIES.lodging.map((type) => (
                <TouchableOpacity
                  key={type.id}
                  style={[styles.categoryChip, actionData.lodgingType === type.id && styles.categoryChipSelected]}
                  onPress={() => updateData('lodgingType', type.id)}
                >
                  <Text style={styles.categoryEmoji}>{type.icon}</Text>
                  <Text style={[styles.categoryLabel, actionData.lodgingType === type.id && styles.categoryLabelSelected]}>
                    {type.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          <View style={styles.formGroup}>
            <Text style={styles.label}>
              Número de huéspedes <Text style={styles.required}>*</Text>
            </Text>
            <View style={styles.inputWithIcon}>
              <Users size={20} color={Colors.textLight} />
              <TextInput
                style={styles.inputWithPadding}
                placeholder="Ej: 4"
                value={actionData.maxGuests}
                onChangeText={(text) => updateData('maxGuests', text)}
                keyboardType="numeric"
              />
            </View>
            <Text style={styles.inputHelper}>
              Cantidad máxima de huéspedes que puede alojar
            </Text>
          </View>

          <View style={styles.formGroup}>
            <Text style={styles.label}>Amenidades</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Jardín de Meditación, Sala de Cristales, Cocina Orgánica..."
              value={actionData.amenities.join(', ')}
              onChangeText={(text) => updateData('amenities', text.split(',').map(a => a.trim()).filter(a => a))}
              multiline
              numberOfLines={3}
            />
            <Text style={styles.inputHelper}>
              Separa cada amenidad con una coma
            </Text>
          </View>
        </>
      )}

      <View style={styles.formGroup}>
        <Text style={styles.label}>
          Categoría <Text style={styles.required}>*</Text>
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>
          {CATEGORIES[actionData.type].map((category) => (
            <TouchableOpacity
              key={category.id}
              style={[styles.categoryChip, actionData.category === category.id && styles.categoryChipSelected]}
              onPress={() => updateData('category', category.id)}
            >
              <Text style={styles.categoryEmoji}>{category.icon}</Text>
              <Text style={[styles.categoryLabel, actionData.category === category.id && styles.categoryLabelSelected]}>
                {category.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>Ubicación</Text>
        <View style={styles.inputWithIcon}>
          <MapPin size={20} color={Colors.textLight} />
          <TextInput
            style={styles.inputWithPadding}
            placeholder="Dirección o ubicación"
            value={actionData.location}
            onChangeText={(text) => updateData('location', text)}
          />
        </View>
        <Text style={styles.inputHelper}>
          Ejemplo: Calle Mayor 123, Madrid o "Online"
        </Text>
      </View>

      <View style={styles.formGroup}>
        <View style={styles.switchRow}>
          <View style={styles.switchInfo}>
            <Globe size={20} color={Colors.textLight} />
            <Text style={styles.switchLabel}>Modalidad online</Text>
          </View>
          <Switch
            value={actionData.isOnline}
            onValueChange={(value) => updateData('isOnline', value)}
            trackColor={{ false: Colors.border, true: Colors.primary }}
            thumbColor={actionData.isOnline ? Colors.white : Colors.textLight}
          />
        </View>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>Número máximo de participantes</Text>
        <View style={styles.inputWithIcon}>
          <Users size={20} color={Colors.textLight} />
          <TextInput
            style={styles.inputWithPadding}
            placeholder="10"
            value={actionData.maxParticipants}
            onChangeText={(text) => {
              updateData('maxParticipants', text);
              updateData('availableSpots', text); // Link available spots to max participants
            }}
            keyboardType="numeric"
          />
        </View>
        <Text style={styles.inputHelper}>
          Número entero (ejemplo: 10, 20, 50)
        </Text>
      </View>

      <View style={styles.formGroup}>
        <Text style={styles.label}>Plazas Disponibles</Text>
        <View style={styles.inputWithIcon}>
          <Users size={20} color={Colors.textLight} />
          <TextInput
            style={styles.inputWithPadding}
            placeholder="10"
            value={actionData.availableSpots}
            onChangeText={(text) => updateData('availableSpots', text)}
            keyboardType="numeric"
          />
        </View>
        <Text style={styles.inputHelper}>
          Número de plazas actualmente disponibles (máximo: {actionData.maxParticipants})
        </Text>
      </View>

      {/* PERMISOS + ESTADO ACTIVO: sólo para SERVICIOS (2026-12-04).
          El backend sólo tiene esas columnas en `services`
          (`services.permissions`, `services.is_active`). Para eventos,
          productos y alojamiento la app preguntaba y el dato se perdía en
          silencio => no se muestra lo que no se guarda. */}
      {actionData.type === 'service' && (
        <>
          <View style={styles.formGroup}>
            <Text style={styles.label}>¿Qué pueden hacer las personas?</Text>
            <Text style={styles.inputHelper}>
              Selecciona las acciones que los participantes podrán realizar
            </Text>
            <View style={styles.permissionsGrid}>
              {(['Ver detalles', 'Reservar', 'Comentar', 'Compartir', 'Cancelar', 'Reprogramar'] as string[]).map((permission) => {
                const isSelected = actionData.permissions.includes(permission);
                return (
                  <TouchableOpacity
                    key={permission}
                    style={[styles.permissionButton, isSelected && styles.permissionButtonSelected]}
                    onPress={() => {
                      const newPermissions = isSelected
                        ? actionData.permissions.filter(p => p !== permission)
                        : [...actionData.permissions, permission];
                      updateData('permissions', newPermissions);
                    }}
                  >
                    <Text style={[styles.permissionText, isSelected && styles.permissionTextSelected]}>
                      {permission}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.formGroup}>
            <View style={styles.switchRow}>
              <View style={styles.switchInfo}>
                <Text style={styles.switchLabel}>Estado Activo</Text>
                <Text style={styles.switchSubtext}>Activar/desactivar este servicio para reservas</Text>
              </View>
              <Switch
                value={actionData.isActive}
                onValueChange={(value) => updateData('isActive', value)}
                trackColor={{ false: Colors.border, true: Colors.success }}
                thumbColor={actionData.isActive ? Colors.white : Colors.textLight}
              />
            </View>
          </View>
        </>
      )}
    </View>
  );

  const renderReview = () => {
    const selectedCategory = CATEGORIES[actionData.type].find(c => c.id === actionData.category);
    return (
      <View style={styles.stepContainer}>
        <Text style={styles.stepTitle}>Revisa tu acción</Text>
        <Text style={styles.stepSubtitle}>
          Confirma que toda la información es correcta
        </Text>

        <View style={styles.reviewCard}>
          <View style={styles.reviewHeader}>
            <View style={styles.reviewTypeIndicator}>
              <Text style={styles.reviewType}>{actionData.type === 'event' ? 'Evento' : actionData.type === 'service' ? 'Servicio' : 'Producto'}</Text>
            </View>
          </View>

          <Text style={styles.reviewTitle}>{actionData.title}</Text>
          {actionData.description && (
            <Text style={styles.reviewDescription}>{actionData.description}</Text>
          )}

          <View style={styles.reviewDetails}>
            <View style={styles.reviewDetailRow}>
              <DollarSign size={16} color={Colors.textLight} />
              <Text style={styles.reviewDetailText}>
                {actionData.price ? formatPrice(actionData.price) : 'Gratuito'}
              </Text>
            </View>

            {selectedCategory && (
              <View style={styles.reviewDetailRow}>
                <Tag size={16} color={Colors.textLight} />
                <Text style={styles.reviewDetailText}>
                  {selectedCategory.icon} {selectedCategory.label}
                </Text>
              </View>
            )}

            {actionData.type === 'event' && (
              <>
                {actionData.isRecurring ? (
                  <>
                    <View style={styles.reviewDetailRow}>
                      <CalendarIcon size={16} color={Colors.textLight} />
                      <Text style={styles.reviewDetailText}>
                        Evento recurrente: {formatDateAR(actionData.recurringStartDate)} - {formatDateAR(actionData.recurringEndDate)}
                      </Text>
                    </View>
                    <View style={styles.reviewDetailRow}>
                      <Clock size={16} color={Colors.textLight} />
                      <Text style={styles.reviewDetailText}>
                        {actionData.eventTime} - {actionData.eventEndTime}
                      </Text>
                    </View>
                    {actionData.recurringDays.length > 0 && (
                      <View style={styles.reviewDetailRow}>
                        <CalendarIcon size={16} color={Colors.textLight} />
                        <Text style={styles.reviewDetailText}>
                          {actionData.recurringDays.map(day => {
                            const dayMap: { [key: string]: string } = {
                              'monday': 'Lun',
                              'tuesday': 'Mar',
                              'wednesday': 'Mié',
                              'thursday': 'Jue',
                              'friday': 'Vie',
                              'saturday': 'Sáb',
                              'sunday': 'Dom'
                            };
                            return dayMap[day];
                          }).join(', ')}
                        </Text>
                      </View>
                    )}
                  </>
                ) : (
                  actionData.eventDate && (
                    <View style={styles.reviewDetailRow}>
                      <CalendarIcon size={16} color={Colors.textLight} />
                      <Text style={styles.reviewDetailText}>
                        {formatDateAR(actionData.eventDate)} a las {actionData.eventTime}
                      </Text>
                    </View>
                  )
                )}
              </>
            )}

            {actionData.type === 'service' && (
              <View style={styles.reviewDetailRow}>
                <Clock size={16} color={Colors.textLight} />
                <Text style={styles.reviewDetailText}>
                  {actionData.duration} minutos
                </Text>
              </View>
            )}

            {actionData.location && (
              <View style={styles.reviewDetailRow}>
                <MapPin size={16} color={Colors.textLight} />
                <Text style={styles.reviewDetailText}>
                  {actionData.location}
                </Text>
              </View>
            )}

            <View style={styles.reviewDetailRow}>
              <Users size={16} color={Colors.textLight} />
              <Text style={styles.reviewDetailText}>
                Máximo {actionData.maxParticipants} participantes
              </Text>
            </View>

            {actionData.isOnline && (
              <View style={styles.reviewDetailRow}>
                <Globe size={16} color={Colors.textLight} />
                <Text style={styles.reviewDetailText}>
                  Modalidad online
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Comisiones (2026-12-04): en el paso de revisión se repite el
            desglose para que el "precio final" sea explícito antes de
            confirmar. */}
        <CommissionBreakdown price={actionData.price} isFree={actionData.isFree} compact />

        {/* ELIMINAR (2026-12-04).
            El editor no tenía forma de borrar: Mati报告ó que desde el
            editor de tablero "no lo deja borrar". Sólo se muestra en modo
            edición, y con confirmación. Para un evento recurrente se borra
            TODA la serie (lo hace el backend). */}
        {isEditMode && (
          <TouchableOpacity
            style={styles.deleteButton}
            onPress={handleDeleteItem}
            accessibilityRole="button"
            accessibilityLabel={`Eliminar ${actionData.title}`}
          >
            <TrashIcon size={18} color={Colors.danger} />
            <Text style={styles.deleteButtonText}>Eliminar</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderCurrentStep = () => {
    switch (currentStep) {
      case 1:
        return renderTypeSelection();
      case 2:
        return renderBasicInfo();
      case 3:
        return renderSpecificDetails();
      case 4:
        return renderReview();
      default:
        return null;
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <ArrowLeft size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {isEditMode ? 'Editar Acción' : 'Crear Acción'}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      {renderProgressBar()}

      <KeyboardAvoidingView
        style={styles.content}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          style={styles.scrollView}
          showsVerticalScrollIndicator={false}
        >
          {renderCurrentStep()}
        </ScrollView>

        {/* Navigation */}
        <View style={styles.navigation}>
          {currentStep > 1 && (
            <TouchableOpacity style={styles.navButton} onPress={prevStep}>
              <Text style={styles.navButtonText}>Anterior</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[
              styles.navButton,
              styles.navButtonPrimary,
              currentStep === 1 && styles.navButtonSingle
            ]}
            onPress={currentStep === totalSteps ? handleSubmit : nextStep}
          >
            <Text style={styles.navButtonPrimaryText}>
              {currentStep === totalSteps
                ? (isEditMode ? 'Guardar' : 'Crear')
                : 'Siguiente'}
            </Text>
            {/* Removed chevron icon for Siguiente button as requested */}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Time Slot Input Modal.
          2026-12-04: el horario ya NO se escribe a mano (antes era un
          `TextInput` con `HH:MM-HH:MM`, que dejaba pasar `10:00-2:00`,
          `25:00-26:00` o `10.00-12.00` y el error sólo aparecía al final).
          Ahora se elige con ruedas táctiles en dos pasos (desde → hasta) y
          se validan el orden y el solapamiento al momento. */}
      <TimeRangePickerModal
        visible={isTimeSlotModalVisible}
        onClose={() => setIsTimeSlotModalVisible(false)}
        existingRanges={actionData.timeSlots}
        onSelect={(range: string) => {
          updateData('timeSlots', [...actionData.timeSlots, range]);
          setIsTimeSlotModalVisible(false);
        }}
      />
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
  },
  progressContainer: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    alignItems: 'center',
  },
  progressBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  progressStep: {
    width: 40,
    height: 4,
    backgroundColor: Colors.border,
    borderRadius: 2,
  },
  progressStepActive: {
    // Gold: `Colors.primary` sobre la página/panel no se distinguía.
    backgroundColor: Colors.gold,
  },
  progressText: {
    fontSize: 14,
    color: Colors.textLight,
  },
  content: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  stepContainer: {
    padding: 20,
  },
  stepTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 8,
  },
  stepSubtitle: {
    fontSize: 16,
    color: Colors.textLight,
    marginBottom: 32,
  },
  typeGrid: {
    gap: 16,
  },
  typeCard: {
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 16,
    backgroundColor: Colors.surface,
    borderWidth: 2,
    borderColor: Colors.border,
    padding: 20,
  },
  typeCardSelected: {
    // Gold: la card de tipo seleccionada era `Colors.primary` (#16293a) sobre
    // el fondo de la página = 1.18:1 => no se distinguía de las demás.
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  typeCardContent: {
    alignItems: 'center',
  },
  typeCardGradient: {
    padding: 24,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
    borderRadius: 16,
  },
  typeCardTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
    textAlign: 'center',
  },
  typeCardTitleSelected: {
    color: Colors.textOnGold,
  },
  typeCardSubtitle: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
  },
  typeCardSubtitleSelected: {
    color: Colors.textOnGold,
  },
  formGroup: {
    marginBottom: 24,
  },
  formRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 24,
  },
  formGroupHalf: {
    flex: 1,
  },
  label: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 8,
  },
  required: {
    color: Colors.error,
  },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: Colors.text,
    backgroundColor: Colors.panel,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  inputWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    backgroundColor: Colors.panel,
    gap: 12,
  },
  inputWithPadding: {
    flex: 1,
    paddingVertical: 14,
    fontSize: 16,
    color: Colors.text,
  },
  inputDisabled: {
    opacity: 0.6,
    backgroundColor: Colors.background,
  },
  inputSuffix: {
    fontSize: 16,
    color: Colors.textLight,
    fontWeight: '500',
  },
  inputHelper: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 4,
  },
  imagePickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: Colors.border,
    borderRadius: 12,
    padding: 18,
    backgroundColor: Colors.surface,
    marginTop: 8,
  },
  imagePickerText: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.clay,
  },
  imagePreviewWrap: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    marginTop: 8,
  },
  imagePreview: {
    width: '100%',
    aspectRatio: 16 / 9,
  },
  imagePreviewActions: {
    flexDirection: 'row',
    gap: 8,
    padding: 10,
  },
  imageButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  imageButtonDanger: {
    borderColor: Colors.danger,
  },
  imageButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.text,
  },
  imageButtonTextDanger: {
    color: Colors.danger,
  },
  categoryScroll: {
    marginTop: 8,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginRight: 12,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 20,
    gap: 8,
  },
  categoryChipSelected: {
    // Gold: `Colors.primary` sobre la card = 1.18:1 (chip seleccionado invisible).
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  categoryEmoji: {
    fontSize: 16,
  },
  categoryLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text,
  },
  categoryLabelSelected: {
    color: Colors.white,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  switchInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchLabel: {
    fontSize: 16,
    color: Colors.text,
  },
  reviewCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  reviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  // Botón "Eliminar" del editor (2026-12-04)
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.danger,
    backgroundColor: 'transparent',
  },
  deleteButtonText: {
    color: Colors.danger,
    fontWeight: '700',
    fontSize: 15,
  },
  reviewTypeIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reviewType: {
    fontSize: 14,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  reviewTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 8,
  },
  reviewDescription: {
    fontSize: 16,
    color: Colors.textLight,
    lineHeight: 24,
    marginBottom: 16,
  },
  reviewDetails: {
    gap: 12,
  },
  reviewDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reviewDetailText: {
    fontSize: 14,
    color: Colors.textLight,
    flex: 1,
  },
  navigation: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 16,
    gap: 12,
    backgroundColor: Colors.background,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  navButton: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderWidth: 2,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingVertical: 0,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    display: 'flex',
    flexDirection: 'row',
  },
  navButtonPrimary: {
    // Gold: la barra de navegación es `Colors.background` (#0f1a24) y el
    // botón era `Colors.primary` (#16293a) => 1.18:1, el botón "Siguiente"
    // (el que crea el servicio/evento) era invisible.
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
    flexDirection: 'row',
    gap: 8,
  },
  navButtonSingle: {
    flex: 1,
  },
  navButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    textAlignVertical: 'center',
    textAlign: 'center',
    flex: 1,
  },
  navButtonPrimaryText: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.textOnGold,
    textAlignVertical: 'center',
    textAlign: 'center',
    paddingVertical: 0,
    includeFontPadding: false,
  },

  // Schedule styles
  scheduleSection: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 20,
    marginTop: 16,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 20,
  },
  switchSubtext: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 2,
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  dayChip: {
    backgroundColor: Colors.background,
    borderWidth: 2,
    borderColor: Colors.border,
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 16,
    minWidth: 50,
    alignItems: 'center',
  },
  dayChipSelected: {
    // Gold: `Colors.primary` sobre la card = 1.18:1 (día seleccionado invisible).
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  dayLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.text,
  },
  dayLabelSelected: {
    color: Colors.white,
  },
  timeSlotsContainer: {
    marginTop: 8,
    gap: 8,
  },
  timeSlotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.background,
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  timeSlotText: {
    fontSize: 16,
    color: Colors.text,
    fontFamily: 'monospace',
  },
  removeSlotButton: {
    backgroundColor: Colors.error,
    borderRadius: 12,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeSlotText: {
    color: Colors.white,
    fontSize: 14,
    fontWeight: 'bold',
  },
  addSlotButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
    borderWidth: 2,
    // Borde discontínuo: `Colors.primary` sobre `Colors.background` = 1.18:1
    // => el borde punteado del "Agregar horario" era invisible.
    borderColor: Colors.gold,
    borderStyle: 'dashed',
    borderRadius: 8,
    paddingVertical: 16,
    gap: 8,
  },
  addSlotText: {
    fontSize: 16,
    color: Colors.clay,
    fontWeight: '500',
  },

  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    backgroundColor: Colors.panel,
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 8,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 14,
    color: Colors.textLight,
    textAlign: 'center',
    marginBottom: 4,
  },
  modalExample: {
    fontSize: 12,
    color: Colors.textLight,
    textAlign: 'center',
    fontStyle: 'italic',
    marginBottom: 20,
  },
  modalInput: {
    borderWidth: 2,
    borderColor: Colors.border,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 20,
    fontFamily: 'monospace',
    // Sin `color`, react-native-web pinta el texto negro sobre `modalContent`
    // (Colors.panel oscuro) = ilegible mientras se escribe.
    color: Colors.text,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 0,
    borderRadius: 12,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
    shadowColor: Colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
    display: 'flex',
    flexDirection: 'row',
  },
  modalCancelButton: {
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  modalConfirmButton: {
    // Gold: `Colors.primary` sobre el fondo del modal = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
  },
  modalCancelText: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    letterSpacing: 0.5,
    textAlignVertical: 'center',
    textAlign: 'center',
    paddingVertical: 0,
    includeFontPadding: false,
  },
  modalConfirmText: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.textOnGold,
    letterSpacing: 0.5,
    textAlignVertical: 'center',
    textAlign: 'center',
    paddingVertical: 0,
    includeFontPadding: false,
  },
  // New styles for enhanced functionality
  permissionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  permissionButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.panel,
  },
  permissionButtonSelected: {
    // Gold: `Colors.primary` sobre `Colors.panel` = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    borderColor: Colors.gold,
  },
  permissionText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.text,
  },
  permissionTextSelected: {
    color: Colors.textOnGold,
  },
});