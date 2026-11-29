import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import { StyleSheet, View, Text, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { UserProvider } from '@/hooks/user-store';
import { CalendarProvider } from '@/hooks/calendar-store';
import { FoodCartProvider } from '@/hooks/food-cart-store';
import { VendorProvider } from '@/hooks/vendor-store';
import { ProductsProvider } from '@/hooks/products-store';
import { ServicesProvider } from '@/hooks/services-store';
import { NotificationProvider } from '@/hooks/notification-store';
import { useGlobalSocketConnection } from '@/hooks/useGlobalSocketConnection';
import CustomSplashScreen from '@/components/SplashScreen';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AppSettingsProvider, useAppSettings, shouldSkipOnboarding } from '@/hooks/app-settings-store';
import { Colors } from '@/constants/colors';
import { installWebAlert } from '@/utils/alert-web';

// En web, Alert.alert es un no-op: lo reemplazamos antes de renderizar nada.
installWebAlert();

SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

// Tema oscuro microCósmos: evita el fondo claro por defecto de React Navigation
const navTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: Colors.accent,
    background: Colors.background,
    card: Colors.primary,
    text: Colors.text,
    border: Colors.surfaceBorder,
    notification: Colors.accent,
  },
};

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  errorText: {
    textAlign: 'center',
    color: '#666',
  },
});

function RootLayoutNav() {
  useGlobalSocketConnection();
  const { settings, isLoading } = useAppSettings();
  const router = useRouter();

  if (__DEV__) {
    console.log('RootLayoutNav - isLoading:', isLoading, 'hasCompletedOnboarding:', settings.hasCompletedOnboarding);
  }

  useEffect(() => {
    try {
      // El onboarding solo se fuerza en la app nativa. En web redirigía a
      // `/onboarding` en TODAS las rutas (incluidas /admin, /profile y
      // /calendar) porque el host de producción `*.expo.app` no figuraba en
      // la lista de "preview".
      if (!isLoading && !settings.hasCompletedOnboarding && !shouldSkipOnboarding()) {
        router.replace('/onboarding');
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error in RootLayoutNav useEffect:', error);
      }
    }
  }, [isLoading, settings.hasCompletedOnboarding, router]);

  return (
    <Stack
      screenOptions={{
        headerBackTitle: 'Back',
        headerStyle: { backgroundColor: Colors.primary },
        headerTintColor: Colors.text,
        headerTitleStyle: { color: Colors.text },
        contentStyle: { backgroundColor: Colors.background },
      }}
    >
      <Stack.Screen name="onboarding" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="signup" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="calendar" options={{ presentation: 'modal', title: 'Mi Calendario' }} />
      <Stack.Screen name="payment" options={{ presentation: 'modal', title: 'Pago' }} />
      <Stack.Screen name="restaurant/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="menu-item/[id]" options={{ presentation: 'modal', headerShown: false }} />
      <Stack.Screen name="cart" options={{ presentation: 'modal', title: 'Carrito' }} />
      <Stack.Screen name="checkout" options={{ presentation: 'modal', title: 'Checkout' }} />
      <Stack.Screen name="order-tracking/[id]" options={{ presentation: 'modal', title: 'Seguimiento' }} />
      <Stack.Screen name="notifications" options={{ presentation: 'modal', title: 'Notificaciones' }} />
      <Stack.Screen name="order-history" options={{ presentation: 'modal', title: 'Mis Pedidos' }} />
      <Stack.Screen name="vendor-dashboard" options={{ headerShown: false }} />
      <Stack.Screen name="modal" options={{ presentation: 'modal' }} />
      <Stack.Screen name="settings" options={{ presentation: 'modal', title: 'Settings' }} />
      <Stack.Screen name="privacy" options={{ presentation: 'modal', title: 'Privacy Policy' }} />
      <Stack.Screen name="help" options={{ presentation: 'modal', title: 'Help & Support' }} />
      <Stack.Screen name="add-event" options={{ presentation: 'modal', title: 'Add Event' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout>;
    
    const initializeApp = async () => {
      try {
        if (__DEV__) {
          console.log('Initializing app...');
        }
        await SplashScreen.hideAsync();
        
        // Reduce splash time on web (no waiting on the preview host list).
        const isWeb = Platform.OS === 'web';
        const splashDuration = isWeb ? 500 : 2000;
        if (__DEV__) {
          console.log('Splash duration:', splashDuration, 'Web:', isWeb);
        }
        
        timeoutId = setTimeout(() => {
          if (__DEV__) {
            console.log('App ready!');
          }
          setIsReady(true);
        }, splashDuration);
      } catch (err) {
        if (__DEV__) {
          console.error('Error initializing app:', err);
        }
        setError(err instanceof Error ? err.message : 'Unknown error');
        setIsReady(true); // Still show the app even if there's an error
      }
    };

    initializeApp();
    
    return () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, []);

  if (!isReady) {
    return <CustomSplashScreen />;
  }

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorTitle}>App Error</Text>
        <Text style={styles.errorText}>{error}</Text>
      </View>
    );
  }

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AppSettingsProvider>
          <UserProvider>
            <CalendarProvider>
              <NotificationProvider>
                <ServicesProvider>
                  <ProductsProvider>
                    <FoodCartProvider>
                      <VendorProvider>
                        <GestureHandlerRootView style={styles.rootContainer}>
                          <ThemeProvider value={navTheme}>
                            <RootLayoutNav />
                          </ThemeProvider>
                        </GestureHandlerRootView>
                      </VendorProvider>
                    </FoodCartProvider>
                  </ProductsProvider>
                </ServicesProvider>
              </NotificationProvider>
            </CalendarProvider>
          </UserProvider>
        </AppSettingsProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}