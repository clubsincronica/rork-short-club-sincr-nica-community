import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { CheckCircle2, XCircle } from 'lucide-react-native';
import { Colors } from '@/constants/colors';
import { apiRequest } from '@/utils/api';

/**
 * Pantalla de retorno del OAuth de MercadoPago.
 * El backend redirige acá después de intercambiar el code por el token
 * (MERCADOPAGO_SUCCESS_REDIRECT debe apuntar a <APP_URL>/mp-connected).
 */
export default function MpConnectedScreen() {
  const router = useRouter();
  const [status, setStatus] = useState<'checking' | 'connected' | 'error'>('checking');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiRequest<any>('/api/oauth/mp/status', { auth: true });
        if (!cancelled) setStatus(data?.connected ? 'connected' : 'error');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <View style={styles.container}>
      {status === 'checking' && <ActivityIndicator size="large" color={Colors.gold} />}

      {status === 'connected' && (
        <>
          <CheckCircle2 size={64} color={Colors.gold} />
          <Text style={styles.title}>¡MercadoPago conectado!</Text>
          <Text style={styles.subtitle}>
            Tu cuenta ya está vinculada. Ya podés recibir pagos por tus servicios y reservas.
          </Text>
        </>
      )}

      {status === 'error' && (
        <>
          <XCircle size={64} color={Colors.danger ?? '#ff6b6b'} />
          <Text style={styles.title}>No pudimos verificar la conexión</Text>
          <Text style={styles.subtitle}>
            Volvé a intentar la vinculación desde Perfil · Métodos de pago.
          </Text>
        </>
      )}

      <TouchableOpacity style={styles.button} onPress={() => router.replace('/profile')}>
        <Text style={styles.buttonText}>Volver al perfil</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  title: {
    color: Colors.text,
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 6,
  },
  subtitle: {
    color: Colors.textLight,
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 21,
  },
  button: {
    marginTop: 18,
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 12,
  },
  buttonText: {
    color: Colors.textOnGold,
    fontWeight: '700',
    fontSize: 15,
  },
});
