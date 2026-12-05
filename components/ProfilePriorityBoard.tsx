import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { Trash2 } from 'lucide-react-native';
import { FloatingCard } from './FloatingCard';
import { Colors } from '@/constants/colors';
import { ProfilePriorityItem } from '@/types/user';

interface ProfilePriorityBoardProps {
  items: ProfilePriorityItem[];
  customization: Record<string, any>;
  isEditing?: boolean;
  isOwnProfile?: boolean;
  onEditItem?: (item: ProfilePriorityItem) => void;
  onDeleteItem?: (item: ProfilePriorityItem) => void;
  onItemPress?: (item: ProfilePriorityItem) => void;
  onAddItem?: () => void;
}

export function ProfilePriorityBoard({ 
  items, 
  customization, 
  isEditing = false, 
  isOwnProfile = false, 
  onEditItem, 
  onDeleteItem, 
  onItemPress 
}: ProfilePriorityBoardProps) {
  console.log('ProfilePriorityBoard: Received items:', items.length);
  console.log('ProfilePriorityBoard: Edit mode:', isEditing, 'Own profile:', isOwnProfile);
  console.log('ProfilePriorityBoard: onEditItem function provided:', !!onEditItem);
  console.log('🔍 ProfilePriorityBoard: Item details:', items.map(item => ({
    id: item.id,
    type: item.type,
    title: item.title,
    providerId: 'N/A' // Remove the metadata access that's causing compile error
  })));
  
  // Sort items chronologically - events by upcoming dates first
  const sortedItems = [...items].sort((a, b) => {
    if (a.type === 'event' && b.type !== 'event') return -1;
    if (b.type === 'event' && a.type !== 'event') return 1;
    
    if (a.type === 'event' && b.type === 'event') {
      const aDate = new Date(a.metadata?.date || '9999-12-31');
      const bDate = new Date(b.metadata?.date || '9999-12-31');
      return aDate.getTime() - bDate.getTime();
    }
    
    return 0;
  });
  
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Mi Tablero</Text>
        <Text style={styles.subtitle}>{String(sortedItems.length)} elementos</Text>
      </View>

      <ScrollView 
        horizontal 
        showsHorizontalScrollIndicator={false}
        style={styles.itemsContainer}
        contentContainerStyle={styles.itemsContent}
      >
        {sortedItems.map((item) => {
          // Ensure all values are safe for rendering
          const safeTitle = item?.title ? String(item.title) : 'Sin título';
          const safeDescription = item?.description ? String(item.description) : 'Sin descripción';
          const safeType = item?.type ? String(item.type) : 'tipo desconocido';
          const safePrice = (item?.price !== undefined && item?.price !== null) ? String(item.price) : null;
          const safeDate = item?.metadata?.date ? String(item.metadata.date) : null;
          
          const handlePress = () => {
            if (!item) return;
            if (isEditing && isOwnProfile && onEditItem) {
              console.log('ProfilePriorityBoard: Edit mode - navigating to edit for:', safeTitle);
              onEditItem(item);
            } else if (onItemPress) {
              console.log('ProfilePriorityBoard: Regular mode - handling press for:', safeTitle);
              onItemPress(item);
            }
          };

          return (
            <TouchableOpacity 
              key={item.id} 
              style={styles.item}
              onPress={handlePress}
              activeOpacity={0.9}
            >
              <View style={styles.cardContent}>
                <Text style={styles.itemTitle}>{safeTitle}</Text>
                <Text style={styles.itemDescription}>{safeDescription}</Text>
                {safeDate && (
                  <Text style={styles.itemDate}>📅 {safeDate}</Text>
                )}
                {/* Serie recurrente (2026-12-04): en el tablero la serie es
                    UNA sola card, así que hay que decir cuántas fechas tiene
                    (antes ese dato sólo aparecía al abrir el detalle). */}
                {item.metadata?.isRecurring && item.metadata?.occurrenceCount ? (
                  <Text style={styles.itemRecurrence}>
                    🔁 Recurrente · {item.metadata.occurrenceCount} fechas
                  </Text>
                ) : null}
                <Text style={styles.itemType}>{safeType}</Text>
                {safePrice && (
                  <Text style={styles.itemPrice}>${safePrice}</Text>
                )}
                {isEditing && isOwnProfile && (
                  <Text style={styles.editHint}>✏️ Toca para editar</Text>
                )}
                {isEditing && isOwnProfile && onDeleteItem && (
                  <TouchableOpacity
                    style={styles.deleteButton}
                    onPress={(e: any) => {
                      // El botón vive DENTRO de la card clickeable: sin cortar
                      // la propagación, en web el click también disparaba la
                      // navegación a editar.
                      e?.stopPropagation?.();
                      onDeleteItem(item);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Eliminar ${safeTitle}`}
                    testID={`delete-item-${safeType}-${item.id}`}
                  >
                    <Trash2 size={16} color={Colors.danger} />
                    <Text style={styles.deleteButtonText}>Eliminar</Text>
                  </TouchableOpacity>
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 20 },
  header: { paddingHorizontal: 20, marginBottom: 16 },
  title: { fontSize: 20, fontWeight: '600', color: Colors.text, marginBottom: 4 },
  subtitle: { fontSize: 14, color: Colors.textLight },
  itemsContainer: { 
    paddingLeft: 20, 
    paddingVertical: 24, 
    minHeight: 480,
    height: 500
  },
  itemsContent: { paddingRight: 20 },
  item: { 
    width: 300, 
    minHeight: 450,
    marginRight: 16,
    backgroundColor: Colors.surface,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5
  },
  cardContent: { 
    padding: 20, 
    flex: 1, 
    justifyContent: 'flex-start',
    alignItems: 'stretch',
    backgroundColor: 'transparent'
  },
  itemTitle: { 
    fontSize: 18, 
    fontWeight: '600', 
    color: Colors.text, 
    marginBottom: 12,
    lineHeight: 24
  },
  itemDescription: { 
    fontSize: 14, 
    color: Colors.textLight, 
    marginBottom: 12,
    lineHeight: 20,
    flexWrap: 'wrap',
    flexShrink: 1
  },
  itemType: {
    fontSize: 12,
    color: Colors.clay,
    fontWeight: '500',
    marginBottom: 8,
    textTransform: 'capitalize'
  },
  itemDate: {
    fontSize: 12,
    color: Colors.successText,
    marginBottom: 8,
    fontWeight: '500'
  },
  itemRecurrence: {
    fontSize: 12,
    color: Colors.textLight,
    marginBottom: 8,
    fontWeight: '600'
  },
  itemPrice: {
    fontSize: 16,
    color: Colors.gold,
    fontWeight: '700',
    marginTop: 8
  },
  editHint: {
    fontSize: 12,
    color: Colors.gold,
    fontWeight: '500',
    marginTop: 8,
    fontStyle: 'italic',
    textAlign: 'center'
  },
  // Botón de borrar por card (solo en modo editar). Fondo `panel` + borde
  // `surfaceBorder` para que NO se funda con el fondo de la card (`surface`).
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 'auto',
    paddingTop: 12,
    paddingBottom: 4,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceBorder,
  },
  deleteButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.danger,
  },
});
