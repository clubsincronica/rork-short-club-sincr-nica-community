import createContextHook from '@nkzw/create-context-hook';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { User, PaymentMethod, UserPreferences, BankAccount } from '@/types/user';
import { apiRequest, AUTH_TOKEN_KEY } from '@/utils/api';

export interface LoginInput {
  email: string;
  password?: string;
  name?: string;
}

/**
 * El backend guarda `services`/`interests` como JSON. Los aceptamos como array,
 * JSON string o lista separada por comas y devolvemos siempre string[].
 */
function toStringList(value: any): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item : item?.name))
      .filter((item): item is string => Boolean(item));
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      return toStringList(JSON.parse(value));
    } catch {
      return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }
  return [];
}

/**
 * El backend devuelve columnas de Postgres (`is_host`, `created_at`, ...).
 * Acá las normalizamos al shape que usa el front.
 */
export function normalizeUser(raw: any): User {
  const role = String(raw?.role || '').toLowerCase();
  const isServiceProvider = Boolean(
    raw?.isServiceProvider ??
      raw?.isHost ??
      raw?.is_host ??
      ['provider', 'admin', 'superuser', 'host'].includes(role)
  );
  const specialties = toStringList(raw?.specialties);
  const services = toStringList(raw?.services);
  // Avatares guardados como file:// local del teléfono no cargan en web.
  const rawAvatar = typeof raw?.avatar === 'string' ? raw.avatar : '';
  const avatar = /^https?:\/\//i.test(rawAvatar) ? rawAvatar : undefined;

  return {
    id: String(raw?.id ?? ''),
    name: raw?.name || 'Usuario',
    email: raw?.email || '',
    avatar,
    bio: raw?.bio || undefined,
    location: raw?.location || undefined,
    coordinates:
      raw?.latitude != null && raw?.longitude != null
        ? { latitude: Number(raw.latitude), longitude: Number(raw.longitude) }
        : undefined,
    phone: raw?.phone || undefined,
    specialties: specialties.length > 0 ? specialties : services,
    interests: toStringList(raw?.interests),
    isServiceProvider,
    role: raw?.role ? String(raw.role).toLowerCase() : undefined,
    rating: Number(raw?.rating ?? 0),
    reviewCount: Number(raw?.reviewCount ?? raw?.review_count ?? 0),
    joinedDate: raw?.joinedDate || raw?.created_at || '',
    verified: Boolean(raw?.verified ?? false),
    created_at: raw?.created_at,
    updated_at: raw?.updated_at,
  };
}

/**
 * El backend devuelve las cuentas bancarias con columnas de Postgres
 * (`account_number`, `is_primary`, ...). Las normalizamos al shape del front.
 */
export function normalizeBankAccount(raw: any): BankAccount {
  return {
    id: Number(raw?.id ?? 0),
    accountNumber: String(raw?.account_number ?? raw?.accountNumber ?? ''),
    bankName: String(raw?.bank_name ?? raw?.bankName ?? ''),
    accountType: (raw?.account_type ?? raw?.accountType ?? 'checking') as 'checking' | 'savings',
    accountHolderName: String(raw?.account_holder_name ?? raw?.accountHolderName ?? ''),
    percentage: Number(raw?.percentage ?? 0),
    nickname: raw?.nickname || undefined,
    isDefault: Boolean(raw?.is_primary ?? raw?.isDefault ?? false),
    isVerified: Boolean(raw?.is_verified ?? raw?.isVerified ?? false),
    createdAt: String(raw?.created_at ?? raw?.createdAt ?? ''),
  };
}

export const [UserProvider, useUser] = createContextHook(() => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>({
    notifications: true,
    newsletter: false,
    language: 'es',
    theme: 'light',
    autoBooking: false,
  });
  const queryClient = useQueryClient();

  const userQuery = useQuery({
    queryKey: ['currentUser'],
    queryFn: async () => {
      const stored = await AsyncStorage.getItem('currentUser');
      if (!stored) return null;
      try {
        return normalizeUser(JSON.parse(stored));
      } catch {
        return null;
      }
    },
  });

  const paymentMethodsQuery = useQuery({
    queryKey: ['paymentMethods'],
    queryFn: async () => {
      const stored = await AsyncStorage.getItem('paymentMethods');
      return stored ? JSON.parse(stored) : [];
    },
  });

  const preferencesQuery = useQuery({
    queryKey: ['userPreferences'],
    queryFn: async () => {
      const stored = await AsyncStorage.getItem('userPreferences');
      return stored
        ? JSON.parse(stored)
        : {
            notifications: true,
            newsletter: false,
            language: 'es',
            theme: 'light',
            autoBooking: false,
          };
    },
  });

  const loginMutation = useMutation({
    mutationFn: async (input: LoginInput | User) => {
      const email = (input as LoginInput).email;
      const password = (input as LoginInput).password;
      const name = (input as LoginInput).name;

      if (!email) throw new Error('El email es obligatorio.');

      // POST /api/auth devuelve { user, token, isNewUser }.
      // Los errores del backend (401 credenciales, 400 validación) se propagan.
      const data = await apiRequest<any>('/api/auth', {
        method: 'POST',
        body: { email, password: password || undefined, name: name || undefined },
      });

      const user = normalizeUser(data?.user ?? data);
      if (!user.email) throw new Error('El servidor devolvió un usuario inválido.');

      if (data?.token) await AsyncStorage.setItem(AUTH_TOKEN_KEY, data.token);
      // GUARDA INMEDIATO en AsyncStorage y queryClient - SIN esperar próximo render
      await AsyncStorage.setItem('currentUser', JSON.stringify(user));
      queryClient.setQueryData(['currentUser'], user);

      const pms: PaymentMethod[] = [];
      await AsyncStorage.setItem('paymentMethods', JSON.stringify(pms));
      queryClient.setQueryData(['paymentMethods'], pms);

      return { user, paymentMethods: pms };
    },
    onSuccess: ({ user, paymentMethods }) => {
      // Refuerzo inmediato: asegurar que el estado sea el correcto al terminar
      setCurrentUser(user);
      setPaymentMethods(paymentMethods);
      // Ya fue grabado arriba en la mutationFn, pero doble seguridad:
      queryClient.setQueryData(['currentUser'], user);
      queryClient.setQueryData(['paymentMethods'], paymentMethods);
    },
    onError: (error) => {
      if (__DEV__) console.error('Login failed:', error);
    },
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await AsyncStorage.removeItem('currentUser');
      await AsyncStorage.removeItem('paymentMethods');
      await AsyncStorage.removeItem(AUTH_TOKEN_KEY);
      return null;
    },
    onSuccess: () => {
      setCurrentUser(null);
      setPaymentMethods([]);
      queryClient.setQueryData(['currentUser'], null);
      queryClient.setQueryData(['paymentMethods'], []);
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: async (updates: Partial<User>) => {
      if (!currentUser) throw new Error('No hay usuario logueado');
      const updatedUser = normalizeUser({ ...currentUser, ...updates });

      // Best effort: si el backend falla, conservamos el cambio local.
      try {
        await apiRequest(`/api/users/${currentUser.id}`, {
          method: 'PUT',
          auth: true,
          body: {
            name: updatedUser.name,
            bio: updatedUser.bio,
            location: updatedUser.location,
            avatar: updatedUser.avatar,
            interests: updatedUser.interests,
            isHost: updatedUser.isServiceProvider,
          },
        });
      } catch (error) {
        if (__DEV__) console.warn('No se pudo guardar el perfil en el backend:', error);
      }

      await AsyncStorage.setItem('currentUser', JSON.stringify(updatedUser));
      return updatedUser;
    },
    onSuccess: (user) => {
      setCurrentUser(user);
      queryClient.setQueryData(['currentUser'], user);
    },
  });

  const updatePreferencesMutation = useMutation({
    mutationFn: async (updates: Partial<UserPreferences>) => {
      const updatedPreferences = { ...preferences, ...updates };
      await AsyncStorage.setItem('userPreferences', JSON.stringify(updatedPreferences));
      return updatedPreferences;
    },
    onSuccess: (prefs) => {
      setPreferences(prefs);
      queryClient.setQueryData(['userPreferences'], prefs);
    },
  });

  const addPaymentMethodMutation = useMutation({
    mutationFn: async (method: Omit<PaymentMethod, 'id'>) => {
      const newMethod: PaymentMethod = {
        ...method,
        id: Date.now().toString(),
      };
      const updatedMethods = [...paymentMethods, newMethod];
      await AsyncStorage.setItem('paymentMethods', JSON.stringify(updatedMethods));
      return updatedMethods;
    },
    onSuccess: (methods) => {
      setPaymentMethods(methods);
      queryClient.setQueryData(['paymentMethods'], methods);
    },
  });

  const removePaymentMethodMutation = useMutation({
    mutationFn: async (methodId: string) => {
      const updatedMethods = paymentMethods.filter((m) => m.id !== methodId);
      await AsyncStorage.setItem('paymentMethods', JSON.stringify(updatedMethods));
      return updatedMethods;
    },
    onSuccess: (methods) => {
      setPaymentMethods(methods);
      queryClient.setQueryData(['paymentMethods'], methods);
    },
  });

  const setDefaultPaymentMethodMutation = useMutation({
    mutationFn: async (methodId: string) => {
      const updatedMethods = paymentMethods.map((m) => ({
        ...m,
        isDefault: m.id === methodId,
      }));
      await AsyncStorage.setItem('paymentMethods', JSON.stringify(updatedMethods));
      return updatedMethods;
    },
    onSuccess: (methods) => {
      setPaymentMethods(methods);
      queryClient.setQueryData(['paymentMethods'], methods);
    },
  });

  // ── Cuentas bancarias (método de cobro) ────────────────────────────────────
  // Fuente de verdad: el backend (`/api/users/me/bank-accounts`). La copia
  // local en AsyncStorage es solo un caché para pintar rápido.

  const loadBankAccounts = useCallback(async (): Promise<BankAccount[]> => {
    try {
      const rows = await apiRequest<any[]>('/api/users/me/bank-accounts', { auth: true });
      const accounts = (rows || []).map(normalizeBankAccount);
      await AsyncStorage.setItem('bankAccounts', JSON.stringify(accounts));
      setBankAccounts(accounts);
      queryClient.setQueryData(['bankAccounts'], accounts);
      return accounts;
    } catch (error) {
      if (__DEV__) console.warn('No se pudieron cargar las cuentas bancarias:', error);
      const cached = await AsyncStorage.getItem('bankAccounts');
      const accounts = cached ? (JSON.parse(cached) as BankAccount[]) : [];
      setBankAccounts(accounts);
      return accounts;
    }
  }, [queryClient]);

  const addBankAccountMutation = useMutation({
    mutationFn: async (account: Omit<BankAccount, 'id' | 'createdAt' | 'isVerified'>) => {
      await apiRequest('/api/users/me/bank-accounts', {
        method: 'POST',
        auth: true,
        body: {
          accountType: account.accountType,
          accountNumber: account.accountNumber,
          accountHolderName: account.accountHolderName,
          bankName: account.bankName,
          countryCode: 'AR',
          isPrimary: account.isDefault,
          percentage: account.percentage,
          nickname: account.nickname,
        },
      });
      return loadBankAccounts();
    },
  });

  const updateBankAccountMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: number; updates: Partial<BankAccount> }) => {
      await apiRequest(`/api/users/me/bank-accounts/${id}`, {
        method: 'PUT',
        auth: true,
        body: {
          accountType: updates.accountType,
          accountNumber: updates.accountNumber,
          accountHolderName: updates.accountHolderName,
          bankName: updates.bankName,
          countryCode: 'AR',
          isPrimary: updates.isDefault,
          percentage: updates.percentage,
          nickname: updates.nickname,
        },
      });
      return loadBankAccounts();
    },
  });

  const removeBankAccountMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest(`/api/users/me/bank-accounts/${id}`, {
        method: 'DELETE',
        auth: true,
      });
      return loadBankAccounts();
    },
  });

  useEffect(() => {
    if (userQuery.data) {
      setCurrentUser(userQuery.data);
    }
  }, [userQuery.data]);

  useEffect(() => {
    if (paymentMethodsQuery.data) {
      setPaymentMethods(paymentMethodsQuery.data);
    }
  }, [paymentMethodsQuery.data]);

  useEffect(() => {
    if (preferencesQuery.data) {
      setPreferences(preferencesQuery.data);
    }
  }, [preferencesQuery.data]);

  return useMemo(
    () => ({
      currentUser,
      paymentMethods,
      preferences,
      bankAccounts,
      isLoading: userQuery.isLoading,
      login: loginMutation.mutateAsync,
      logout: logoutMutation.mutate,
      updateProfile: updateProfileMutation.mutate,
      updateUser: updateProfileMutation.mutate,
      updatePreferences: updatePreferencesMutation.mutate,
      addPaymentMethod: addPaymentMethodMutation.mutate,
      removePaymentMethod: removePaymentMethodMutation.mutate,
      setDefaultPaymentMethod: setDefaultPaymentMethodMutation.mutate,
      addBankAccount: addBankAccountMutation.mutateAsync,
      updateBankAccount: updateBankAccountMutation.mutateAsync,
      removeBankAccount: removeBankAccountMutation.mutateAsync,
      loadBankAccounts,
      isLoginLoading: loginMutation.isPending,
    }),
    [
      currentUser,
      paymentMethods,
      preferences,
      bankAccounts,
      userQuery.isLoading,
      loginMutation.mutateAsync,
      logoutMutation.mutate,
      updateProfileMutation.mutate,
      updatePreferencesMutation.mutate,
      addPaymentMethodMutation.mutate,
      removePaymentMethodMutation.mutate,
      setDefaultPaymentMethodMutation.mutate,
      addBankAccountMutation.mutateAsync,
      updateBankAccountMutation.mutateAsync,
      removeBankAccountMutation.mutateAsync,
      loadBankAccounts,
      loginMutation.isPending,
    ]
  );
});
