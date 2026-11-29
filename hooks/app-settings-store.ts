import createContextHook from '@nkzw/create-context-hook';
import { useState, useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface Currency {
  code: string;
  symbol: string;
  name: string;
}

export interface Language {
  code: string;
  name: string;
  nativeName: string;
}

export interface AppSettings {
  language: Language | null;
  location: {
    country: string;
    city: string;
    coordinates?: {
      latitude: number;
      longitude: number;
    };
  } | null;
  currency: Currency | null;
  hasCompletedOnboarding: boolean;
}

const STORAGE_KEY = '@app_settings';

/**
 * ¿Hay que forzar el onboarding?
 *
 * Antes se usaba una lista de hosts "preview" (rork / localhost / expo.dev).
 * El dominio real de producción (`*.expo.app`) no estaba en la lista, así que
 * el layout raíz redirigía a `/onboarding` en TODAS las rutas (incluidas
 * /admin, /profile y /calendar) y la app web quedaba inutilizable.
 *
 * Ahora la regla es simple: en **web** nunca se fuerza el onboarding (si el
 * usuario no está logueado va al login; si lo está, a la app). El onboarding
 * queda para la app nativa (iOS/Android), que es donde tiene sentido.
 */
export function shouldSkipOnboarding(): boolean {
  return Platform.OS === 'web';
}

/** Defaults de la temporada: Argentina, español, pesos. */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  language: { code: 'es', name: 'Spanish', nativeName: 'Español' },
  location: { country: 'Argentina', city: 'Mar del Plata' },
  currency: { code: 'ARS', symbol: '$', name: 'Argentine Peso' },
  hasCompletedOnboarding: shouldSkipOnboarding(),
};

export const [AppSettingsProvider, useAppSettings] = createContextHook(() => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      console.log('Loading app settings...');
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        console.log('Loaded settings:', parsed);
        setSettings({ ...DEFAULT_APP_SETTINGS, ...parsed });
      } else {
        console.log('No stored settings found, using defaults');
      }
    } catch (error) {
      console.error('Error loading app settings:', error);
      // Use default settings on error
      setSettings(DEFAULT_APP_SETTINGS);
    } finally {
      setIsLoading(false);
    }
  };

  const saveSettings = async (newSettings: AppSettings) => {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(newSettings));
      setSettings(newSettings);
    } catch (error) {
      console.error('Error saving app settings:', error);
    }
  };

  const updateLanguage = (language: Language) => {
    const updated = { ...settings, language };
    saveSettings(updated);
  };

  const updateLocation = (location: AppSettings['location']) => {
    const updated = { ...settings, location };
    saveSettings(updated);
  };

  const updateCurrency = (currency: Currency) => {
    const updated = { ...settings, currency };
    saveSettings(updated);
  };

  const completeOnboarding = () => {
    const updated = { ...settings, hasCompletedOnboarding: true };
    saveSettings(updated);
  };

  const resetSettings = async () => {
    try {
      await AsyncStorage.removeItem(STORAGE_KEY);
      setSettings(DEFAULT_APP_SETTINGS);
    } catch (error) {
      console.error('Error resetting settings:', error);
    }
  };

  return {
    settings,
    isLoading,
    updateLanguage,
    updateLocation,
    updateCurrency,
    completeOnboarding,
    resetSettings,
  };
});