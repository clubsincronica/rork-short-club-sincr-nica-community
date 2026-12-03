import React, { useState, useMemo } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { X, Calendar, Clock, Users, Check } from '@/components/SmartIcons';
import { Colors } from '@/constants/colors';
import { formatDateLongAR, arToIso, dateFromIso, toIsoDate } from '@/utils/date';
import { router } from 'expo-router';

interface ServiceReservationModalProps {
  visible: boolean;
  onClose: () => void;
  service: {
    id: string;
    title: string;
    description: string;
    price: number;
    duration: number;
    location?: string;
    providerId?: string;
    provider?: {
      name: string;
      avatar?: string;
      id?: string | number;
    };
    rating?: number;
    reviewCount?: number;
    isOnline?: boolean;
    // Schedule fields
    isScheduled?: boolean;
    schedule?: Array<{
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      maxSlots?: number;
    }>;
    startDate?: string;
    endDate?: string;
  } | null;
}

const DAYS_OF_WEEK = [
  'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'
];

export function ServiceReservationModal({ 
  visible, 
  onClose, 
  service
}: ServiceReservationModalProps) {
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedSlot, setSelectedSlot] = useState<{
    startTime: string;
    endTime: string;
  } | null>(null);
  const [isBooking, setIsBooking] = useState(false);

  // Generate available dates with schedule-based time slots
  const availableDates = useMemo(() => {
    if (!service) {
      return [];
    }

    const dates: Array<{
      date: string;
      dayName: string;
      slots: Array<{
        startTime: string;
        endTime: string;
        available: boolean;
      }>;
    }> = [];

    // If service doesn't have a schedule, we can't book specific slots
    if (!service.isScheduled || !service.schedule || service.schedule.length === 0) {
      console.log('📋 ServiceReservationModal: Service has no schedule, cannot generate slots');
      return [];
    }

    const currentDate = new Date();
    
    // Helper to parse DD/MM/YYYY or YYYY-MM-DD
    const parseDate = (d: string) => {
      const parsed = dateFromIso(arToIso(d));
      return parsed ?? new Date();
    };

    const serviceStart = service.startDate ? parseDate(service.startDate) : new Date();
    const serviceEnd = service.endDate ? parseDate(service.endDate) : new Date(currentDate.getTime() + 30 * 24 * 60 * 60 * 1000);
    
    // We only show slots for the next 14 days or until service end
    const lastDayToShow = new Date(currentDate.getTime() + 14 * 24 * 60 * 60 * 1000);
    const endBoundary = serviceEnd < lastDayToShow ? serviceEnd : lastDayToShow;

    // Safety cap for the loop
    const maxDateCount = 30;
    let dateCount = 0;

    for (let d = new Date(currentDate); d <= endBoundary && dateCount < maxDateCount; d.setDate(d.getDate() + 1)) {
      dateCount++;
      // Don't show past dates
      if (d < currentDate && d.toDateString() !== currentDate.toDateString()) continue;
      
      const dayOfWeek = d.getDay();
      
      // Find all schedule items for this day of week
      const daySchedule = (service.schedule || []).filter(s => s.dayOfWeek === dayOfWeek);
      
      if (daySchedule.length > 0) {
        const slots = daySchedule
          .filter(s => s.startTime && s.endTime) // Only valid slots
          .map(s => ({
            startTime: s.startTime,
            endTime: s.endTime,
            available: true
          })).sort((a, b) => a.startTime.localeCompare(b.startTime));

        if (slots.length > 0) {
          dates.push({
            date: toIsoDate(d),
            dayName: DAYS_OF_WEEK[dayOfWeek],
            slots
          });
        }
      }
    }

    return dates;
  }, [service]);

  const selectedDateData = availableDates.find(d => d.date === selectedDate);

  const handleReserve = async () => {
    if (!selectedDate || !selectedSlot || !service) {
      Alert.alert('Error', 'Por favor selecciona una fecha y horario');
      return;
    }

    setIsBooking(true);

    try {
      // La reserva del servicio se crea en el checkout unificado contra el
      // backend real (precio y proveedor salen de la base). Antes se fabricaba
      // un evento falso por cada turno, que además quedaba con el comprador
      // como "proveedor".
      onClose();
      setSelectedDate('');
      setSelectedSlot(null);

      router.push({
        pathname: '/checkout',
        params: {
          type: 'service',
          id: String(service.id),
          date: selectedDate,
          time: selectedSlot.startTime,
        },
      });
    } catch (error) {
      console.error('❌ Error al abrir el checkout:', error);
      Alert.alert('Error', 'No se pudo abrir el checkout. Intentá de nuevo.');
      setIsBooking(false);
    }
  };

  const formatDate = (dateString: string) => {
    // `YYYY-MM-DD` se parsea como UTC: en Argentina (UTC-3) el día correría
    // para atrás. `formatDateAR` parte el string y no suffer ese corrimiento.
    return formatDateLongAR(dateString);
  };

  if (!service) return null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <X size={24} color={Colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>📅 Reservar Cita</Text>
          <TouchableOpacity 
            onPress={handleReserve} 
            style={[
              styles.reserveButton,
              (!selectedDate || !selectedSlot) && styles.reserveButtonDisabled
            ]}
            disabled={!selectedDate || !selectedSlot}
          >
            <Check size={24} color={(!selectedDate || !selectedSlot) ? Colors.textMuted : Colors.textOnGold} />
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
          {/* Service Info */}
          <View style={styles.serviceInfo}>
            <Text style={styles.serviceTitle}>{service.title}</Text>
            <Text style={styles.serviceDescription}>{service.description}</Text>
            <View style={styles.serviceDetails}>
              <Text style={styles.serviceDetail}>💰 ${service.price}</Text>
              <Text style={styles.serviceDetail}>⏱️ {service.duration} min</Text>
              {service.location && (
                <Text style={styles.serviceDetail}>📍 {service.location}</Text>
              )}
            </View>
          </View>

          {/* Date Selection */}
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>📅 Selecciona Fecha</Text>
                <ScrollView 
                  horizontal 
                  showsHorizontalScrollIndicator={false}
                  style={styles.datesScroll}
                >
                  {availableDates.map((dateData) => (
                    <TouchableOpacity
                      key={dateData.date}
                      style={[
                        styles.dateCard,
                        selectedDate === dateData.date && styles.dateCardSelected
                      ]}
                      onPress={() => {
                        console.log('📅 Date selected:', dateData.date);
                        setSelectedDate(dateData.date);
                        setSelectedSlot(null); // Reset slot when changing date
                      }}
                    >
                      <Text style={[
                        styles.dateDayName,
                        selectedDate === dateData.date && styles.dateDayNameSelected
                      ]}>
                        {dateData.dayName}
                      </Text>
                      <Text style={[
                        styles.dateNumber,
                        selectedDate === dateData.date && styles.dateNumberSelected
                      ]}>
                        {formatDate(dateData.date)}
                      </Text>
                      <Text style={[
                        styles.dateSlotsCount,
                        selectedDate === dateData.date && styles.dateSlotsCountSelected
                      ]}>
                        {dateData.slots.length} horario{dateData.slots.length !== 1 ? 's' : ''}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              {/* Time Slots */}
              {selectedDateData && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>🕒 Horarios Disponibles</Text>
                  <View style={styles.slotsContainer}>
                    {selectedDateData.slots.map((slot, index) => (
                      <TouchableOpacity
                        key={index}
                        style={[
                          styles.slotCard,
                          !slot.available && styles.slotCardDisabled,
                          selectedSlot?.startTime === slot.startTime && 
                          selectedSlot?.endTime === slot.endTime && styles.slotCardSelected
                        ]}
                        disabled={!slot.available}
                        onPress={() => {
                          console.log('🕒 Slot selected:', slot);
                          slot.available && setSelectedSlot({
                            startTime: slot.startTime,
                            endTime: slot.endTime
                          })
                        }}
                      >
                        <View style={styles.slotTime}>
                          <Clock size={16} color={
                            selectedSlot?.startTime === slot.startTime && 
                            selectedSlot?.endTime === slot.endTime 
                              ? Colors.textOnGold 
                              : Colors.text
                          } />
                          <Text style={[
                            styles.slotTimeText,
                            selectedSlot?.startTime === slot.startTime && 
                            selectedSlot?.endTime === slot.endTime && styles.slotTimeTextSelected
                          ]}>
                            {slot.startTime} - {slot.endTime}
                          </Text>
                        </View>
                        <View style={styles.slotCapacity}>
                          <Users size={14} color={
                            selectedSlot?.startTime === slot.startTime && 
                            selectedSlot?.endTime === slot.endTime 
                              ? Colors.textOnGold 
                              : Colors.textLight
                          } />
                          <Text style={[
                            styles.slotCapacityText,
                            selectedSlot?.startTime === slot.startTime && 
                            selectedSlot?.endTime === slot.endTime && styles.slotCapacityTextSelected
                          ]}>
                            {slot.available ? 'Disponible' : 'Ocupado'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Reservation Summary */}
              {selectedDate && selectedSlot && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>📋 Resumen de Reserva</Text>
                  <View style={styles.summary}>
                    <Text style={styles.summaryItem}>
                      🎯 Servicio: {service.title}
                    </Text>
                    <Text style={styles.summaryItem}>
                      📅 Fecha: {formatDate(selectedDate)} ({selectedDateData?.dayName})
                    </Text>
                    <Text style={styles.summaryItem}>
                      🕒 Horario: {selectedSlot.startTime} - {selectedSlot.endTime}
                    </Text>
                    <Text style={styles.summaryItem}>
                      💰 Precio: ${service.price}
                    </Text>
                  </View>
                </View>
              )}

              {/* Booking Button */}
              <TouchableOpacity
                style={[
                  styles.bookingButton,
                  (!selectedDate || !selectedSlot || isBooking) && styles.bookingButtonDisabled
                ]}
                onPress={handleReserve}
                disabled={!selectedDate || !selectedSlot || isBooking}
              >
                <Text style={[
                  styles.bookingButtonText,
                  (!selectedDate || !selectedSlot || isBooking) && styles.bookingButtonTextDisabled
                ]}>
                  {isBooking ? '⏳ Abriendo el checkout...' : '💳 Reservar y pagar'}
                </Text>
              </TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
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
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    // Opaco: `Colors.surface` (8% de blanco) sobre el fondo del modal queda
    // casi transparente, igual que el problema reportado en el selector de
    // fechas. Para una hoja/modal va `Colors.panel`.
    backgroundColor: Colors.panel,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Colors.surfaceStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
  },
  reserveButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    // Gold: `Colors.primary` (#16293a) sobre el fondo night sky daba 1.18:1
    // (botón prácticamente invisible). El patrón de la app es gold + tinta.
    backgroundColor: Colors.gold,
    justifyContent: 'center',
    alignItems: 'center',
  },
  reserveButtonDisabled: {
    backgroundColor: Colors.border,
  },
  content: {
    flex: 1,
    padding: 16,
  },
  serviceInfo: {
    backgroundColor: Colors.surface,
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
  },
  serviceTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 8,
  },
  serviceDescription: {
    fontSize: 14,
    color: Colors.textLight,
    marginBottom: 12,
    lineHeight: 20,
  },
  serviceDetails: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  serviceDetail: {
    fontSize: 12,
    color: Colors.text,
    backgroundColor: Colors.surfaceStrong,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  noScheduleContainer: {
    backgroundColor: Colors.surfaceStrong,
    padding: 20,
    borderRadius: 12,
    alignItems: 'center',
  },
  noScheduleText: {
    fontSize: 16,
    color: Colors.text,
    fontWeight: '500',
    marginBottom: 8,
  },
  noScheduleHint: {
    fontSize: 12,
    color: Colors.textLight,
    textAlign: 'center',
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 12,
  },
  datesScroll: {
    flexGrow: 0,
  },
  dateCard: {
    width: 120,
    padding: 12,
    marginRight: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    alignItems: 'center',
  },
  dateCardSelected: {
    borderColor: Colors.gold,
    backgroundColor: Colors.gold,
  },
  dateDayName: {
    fontSize: 12,
    color: Colors.textLight,
    marginBottom: 4,
  },
  dateDayNameSelected: {
    color: Colors.textOnGold,
  },
  dateNumber: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  dateNumberSelected: {
    color: Colors.textOnGold,
  },
  dateSlotsCount: {
    fontSize: 10,
    color: Colors.textLight,
  },
  dateSlotsCountSelected: {
    color: Colors.textOnGold,
  },
  slotsContainer: {
    gap: 8,
  },
  slotCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  slotCardSelected: {
    borderColor: Colors.gold,
    backgroundColor: Colors.gold,
  },
  slotCardDisabled: {
    opacity: 0.5,
    backgroundColor: Colors.surface,
  },
  slotTime: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  slotTimeText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  slotTimeTextSelected: {
    color: Colors.textOnGold,
  },
  slotCapacity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  slotCapacityText: {
    fontSize: 12,
    color: Colors.textLight,
  },
  slotCapacityTextSelected: {
    color: Colors.textOnGold,
  },
  summary: {
    backgroundColor: Colors.surfaceStrong,
    padding: 16,
    borderRadius: 12,
  },
  summaryItem: {
    fontSize: 14,
    color: Colors.text,
    marginBottom: 8,
  },
  bookingButton: {
    // Gold: el botón principal tiene que separarse del fondo night sky.
    // Con `Colors.primary` (#16293a) daba 1.18:1 contra el fondo ( invisible).
    backgroundColor: Colors.gold,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 16,
  },
  bookingButtonDisabled: {
    // Sin `backgroundColor`: el botón conserva el gold y lo que se apaga es
    // el TEXTO (opacity). Si el fondo del estado disabled fuera oscuro, la
    // tinta `Colors.textOnGold` quedaría ilegible encima.
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  bookingButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  bookingButtonTextDisabled: {
    opacity: 0.5,
  },
});