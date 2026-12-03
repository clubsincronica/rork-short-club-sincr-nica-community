import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  X,
  Plus,
  Trash2,
  Edit3,
  DollarSign,
} from '@/components/SmartIcons';
import { useUser } from '@/hooks/user-store';
import { BankAccount } from '@/types/user';
import { Colors } from '@/constants/colors';
import { useRouter } from 'expo-router';

// Removed globalState to use proper React state

export default function BankAccountsManagement() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { bankAccounts, addBankAccount, updateBankAccount, removeBankAccount, loadBankAccounts } = useUser();

  const [modalVisible, setModalVisible] = React.useState(false);
  const [editingAccount, setEditingAccount] = React.useState<BankAccount | null>(null);
  const [formData, setFormData] = React.useState({
    bankName: '',
    accountNumber: '',
    accountHolderName: '',
    percentage: 0,
    nickname: '',
  });

  const [isSaving, setIsSaving] = React.useState(false);

  // Cargamos las cuentas desde el backend (fuente de verdad).
  React.useEffect(() => {
    loadBankAccounts();
  }, [loadBankAccounts]);

  // Paleta propia migrada al tema night sky (antes usaba azules/verdes
  // hardcodeados sobre superficies claras: el título quedaba en 1.03:1).
  const bankColors = {
    primary: Colors.clay,
    primaryLight: Colors.textLight,
    primaryDark: Colors.clay,
    secondary: Colors.surface,
    accent: Colors.clay,
    success: Colors.successText,
    card: Colors.surfaceStrong,
    border: Colors.textMuted,
  };

  const resetForm = () => {
    setFormData({
      bankName: '',
      accountNumber: '',
      accountHolderName: '',
      percentage: 0,
      nickname: '',
    });
    setEditingAccount(null);
  };

  const openAddModal = () => {
    resetForm();
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    resetForm();
  };

  const openEditModal = (account: BankAccount) => {
    setFormData({
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      accountHolderName: account.accountHolderName,
      percentage: account.percentage,
      nickname: account.nickname || '',
    });
    setEditingAccount(account);
    setModalVisible(true);
  };

  const handleSave = async () => {
    if (!formData.bankName || !formData.accountNumber || !formData.accountHolderName) {
      Alert.alert('Error', 'Por favor completa todos los campos obligatorios');
      return;
    }

    const percentage = typeof formData.percentage === 'number' ? formData.percentage : parseFloat(formData.percentage) || 0;

    if (percentage <= 0) {
      Alert.alert('Error', 'El porcentaje debe ser mayor que 0');
      return;
    }

    const currentTotal = (bankAccounts || [])
      .filter((acc: BankAccount) => editingAccount ? acc.id !== editingAccount.id : true)
      .reduce((sum: number, acc: BankAccount) => sum + acc.percentage, 0);

    if (currentTotal + percentage > 100) {
      Alert.alert('Error', `El total de porcentajes no puede exceder 100%. Total actual: ${currentTotal}%, Nuevo: ${percentage}%`);
      return;
    }

    const accountData = {
      ...formData,
      percentage: percentage,
      accountType: 'checking' as const,
      isDefault: (bankAccounts?.length || 0) === 0, // First account is primary
    };

    setIsSaving(true);
    try {
      if (editingAccount) {
        await updateBankAccount({ id: editingAccount.id, updates: accountData });
        Alert.alert('Éxito', 'Cuenta actualizada correctamente');
      } else {
        await addBankAccount(accountData);
        Alert.alert('Éxito', 'Cuenta añadida correctamente');
      }
      closeModal();
    } catch (error) {
      console.error('Error saving bank account:', error);
      Alert.alert('Error', 'Hubo un problema al guardar la cuenta bancaria');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = (id: number) => {
    Alert.alert(
      'Eliminar Cuenta',
      '¿Estás seguro de que deseas eliminar esta cuenta bancaria?',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Eliminar', style: 'destructive', onPress: () => removeBankAccount(id) }
      ]
    );
  };

  const updateFormField = (field: string, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  // Temporarily always enable save button for testing
  const isFormValid = true; // formData.bankName && formData.accountNumber && formData.accountHolderName;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <X size={24} color={Colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>Cuentas Bancarias</Text>
        <TouchableOpacity
          onPress={openAddModal}
          style={styles.addButton}
        >
          <Plus size={24} color={bankColors.primary} />
        </TouchableOpacity>
      </View>

      {/* Bank Accounts List */}
      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.instructionsContainer}>
          <Text style={styles.instructionsTitle}>Gestiona tus Cuentas Bancarias</Text>
          <Text style={styles.instructionsText}>
            Configura múltiples cuentas bancarias y asigna porcentajes de distribución de ingresos.
            El total debe sumar 100%.
          </Text>
        </View>

        {bankAccounts && bankAccounts.length > 0 ? (
          <View style={styles.accountsList}>
            {bankAccounts.map((account: BankAccount) => (
              <View key={account.id} style={styles.accountCard}>
                <View style={styles.accountHeader}>
                  <View style={styles.bankIcon}>
                    <DollarSign size={20} color={bankColors.primary} />
                  </View>
                  <View style={styles.accountInfo}>
                    <Text style={styles.bankName}>{account.bankName}</Text>
                    <Text style={styles.accountNumber}>
                      •••• •••• •••• {account.accountNumber.slice(-4)}
                    </Text>
                    <Text style={styles.accountHolder}>{account.accountHolderName}</Text>
                    {account.nickname && (
                      <Text style={styles.nickname}>"{account.nickname}"</Text>
                    )}
                  </View>
                  <View style={styles.percentageContainer}>
                    <Text style={styles.percentageValue}>{account.percentage}%</Text>
                  </View>
                </View>

                <View style={styles.accountActions}>
                  <TouchableOpacity
                    onPress={() => openEditModal(account)}
                    style={styles.editButton}
                  >
                    <Edit3 size={16} color={bankColors.primary} />
                    <Text style={styles.editButtonText}>Editar</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleDelete(account.id)}
                    style={styles.deleteButton}
                  >
                    <Trash2 size={16} color={Colors.danger} />
                    <Text style={styles.deleteButtonText}>Eliminar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}

            {/* Total Percentage Summary */}
            <View style={styles.summaryCard}>
              <Text style={styles.summaryTitle}>Distribución Total</Text>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Porcentaje asignado:</Text>
                <Text style={styles.summaryValue}>
                  {bankAccounts.reduce((sum: number, acc: BankAccount) => sum + acc.percentage, 0)}%
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Porcentaje restante:</Text>
                <Text style={[
                  styles.summaryValue,
                  { color: 100 - bankAccounts.reduce((sum: number, acc: BankAccount) => sum + acc.percentage, 0) === 0 ? bankColors.success : Colors.warning }
                ]}>
                  {100 - bankAccounts.reduce((sum: number, acc: BankAccount) => sum + acc.percentage, 0)}%
                </Text>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.emptyState}>
            <DollarSign size={64} color={bankColors.border} />
            <Text style={styles.emptyTitle}>Sin Cuentas Bancarias</Text>
            <Text style={styles.emptyDescription}>
              Agrega tu primera cuenta bancaria para comenzar a recibir pagos
            </Text>
            <TouchableOpacity onPress={openAddModal} style={styles.emptyButton}>
              <Plus size={20} color={Colors.textOnGold} />
              <Text style={styles.emptyButtonText}>Agregar Primera Cuenta</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Add/Edit Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={closeModal}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingAccount ? 'Editar Cuenta' : 'Nueva Cuenta Bancaria'}
              </Text>
              <TouchableOpacity
                onPress={closeModal}
                style={styles.modalCloseButton}
              >
                <X size={24} color={Colors.textLight} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} showsVerticalScrollIndicator={false}>
              {/* Bank Name */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Banco *</Text>
                <Text style={styles.inputHelper}>Nombre de la institución bancaria</Text>
                <TextInput
                  style={styles.input}
                  defaultValue={formData.bankName}
                  onChangeText={(text: string) => updateFormField('bankName', text)}
                  placeholder="Ej: Banco Nación, Santander Río"
                  placeholderTextColor={Colors.textLight}
                />
              </View>

              {/* Account Number */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>CBU o Alias *</Text>
                <Text style={styles.inputHelper}>Tu CBU (22 dígitos) o alias de cuenta</Text>
                <TextInput
                  style={styles.input}
                  defaultValue={formData.accountNumber}
                  onChangeText={(text: string) => updateFormField('accountNumber', text)}
                  placeholder="Ej: 2850590940090418135201"
                  placeholderTextColor={Colors.textLight}
                  autoCapitalize="characters"
                />
              </View>

              {/* Account Holder */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Titular de la Cuenta *</Text>
                <Text style={styles.inputHelper}>Nombre completo del titular</Text>
                <TextInput
                  style={styles.input}
                  defaultValue={formData.accountHolderName}
                  onChangeText={(text: string) => updateFormField('accountHolderName', text)}
                  placeholder="Nombre y apellidos"
                  placeholderTextColor={Colors.textLight}
                />
              </View>

              {/* Percentage */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Porcentaje de Ingresos *</Text>
                <Text style={styles.inputHelper}>
                  Porcentaje de ingresos que se depositará en esta cuenta (0-100%)
                </Text>
                <TextInput
                  style={styles.input}
                  defaultValue={formData.percentage ? formData.percentage.toString() : ''}
                  onChangeText={(text: string) => updateFormField('percentage', parseFloat(text) || 0)}
                  placeholder="50"
                  placeholderTextColor={Colors.textLight}
                  keyboardType="numeric"
                />
              </View>

              {/* Nickname */}
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Apodo (Opcional)</Text>
                <Text style={styles.inputHelper}>Un nombre fácil de recordar para esta cuenta</Text>
                <TextInput
                  style={styles.input}
                  defaultValue={formData.nickname}
                  onChangeText={(text: string) => updateFormField('nickname', text)}
                  placeholder="Ej: Cuenta Principal, Ahorros"
                  placeholderTextColor={Colors.textLight}
                />
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                onPress={closeModal}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelButtonText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSave}
                style={[styles.saveButton, { opacity: isFormValid && !isSaving ? 1 : 0.5 }]}
                disabled={!isFormValid || isSaving}
              >
                <Text style={styles.saveButtonText}>
                  {isSaving ? 'Guardando...' : (editingAccount ? 'Actualizar' : 'Guardar')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
    backgroundColor: Colors.panel,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surfaceBorder,
  },
  backButton: {
    padding: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 20,
  },
  addButton: {
    padding: 8,
  },
  content: {
    flex: 1,
    paddingHorizontal: 20,
  },
  instructionsContainer: {
    backgroundColor: Colors.surface,
    padding: 20,
    borderRadius: 16,
    marginTop: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  instructionsTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.clay,
    marginBottom: 8,
  },
  instructionsText: {
    fontSize: 14,
    color: Colors.textLight,
    lineHeight: 20,
  },
  accountsList: {
    marginTop: 20,
    paddingBottom: 20,
  },
  accountCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 3,
    borderWidth: 1,
    borderColor: Colors.surfaceBorder,
  },
  accountHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  bankIcon: {
    width: 40,
    height: 40,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  accountInfo: {
    flex: 1,
  },
  bankName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.clay,
    marginBottom: 4,
  },
  accountNumber: {
    fontSize: 14,
    color: Colors.textLight,
    marginBottom: 2,
  },
  accountHolder: {
    fontSize: 13,
    color: Colors.textLight,
    marginBottom: 4,
  },
  nickname: {
    fontSize: 12,
    color: Colors.successText,
    fontStyle: 'italic',
  },
  percentageContainer: {
    backgroundColor: Colors.surfaceStrong,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
  },
  percentageValue: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.gold,
  },
  accountActions: {
    flexDirection: 'row',
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceBorder,
    gap: 12,
  },
  editButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surfaceStrong,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 6,
  },
  editButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.clay,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 154, 133, 0.15)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    gap: 6,
  },
  deleteButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: Colors.danger,
  },
  summaryCard: {
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 16,
    padding: 20,
    borderWidth: 2,
    borderColor: Colors.surfaceBorder,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.clay,
    marginBottom: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  summaryLabel: {
    fontSize: 14,
    color: Colors.textLight,
  },
  summaryValue: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.gold,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 40,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginTop: 20,
    marginBottom: 8,
  },
  emptyDescription: {
    fontSize: 16,
    color: Colors.textLight,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 30,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.gold,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  emptyButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: Colors.panel,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: Colors.surfaceBorder,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
  },
  modalCloseButton: {
    padding: 4,
  },
  modalBody: {
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  inputGroup: {
    marginBottom: 24,
  },
  inputLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
  },
  inputHelper: {
    fontSize: 13,
    color: Colors.textLight,
    marginBottom: 8,
    lineHeight: 18,
  },
  input: {
    borderWidth: 2,
    borderColor: Colors.surfaceBorder,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: Colors.text,
    // `Colors.panelElevated`: el modal ya es `Colors.panel`, con el mismo
    // color el input no se distinguia.
    backgroundColor: Colors.panelElevated,
  },
  modalFooter: {
    flexDirection: 'row',
    padding: 20,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.surfaceBorder,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: Colors.surfaceStrong,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
  },
  saveButton: {
    flex: 1,
    backgroundColor: Colors.gold,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
});