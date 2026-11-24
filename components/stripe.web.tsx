// Web stub for Stripe: @stripe/stripe-react-native imports native-only modules
// (codegenNativeCommands) and cannot be bundled for web.
// Card payments stay available on the native app only.
import React from 'react';

export type StripeSheetResult = {
  error?: { code?: string; message: string };
};

export type InitPaymentSheetParams = {
  paymentIntentClientSecret: string;
  merchantDisplayName?: string;
  [key: string]: unknown;
};

const UNSUPPORTED: StripeSheetResult = {
  error: {
    code: 'Unsupported',
    message: 'El pago con tarjeta no est\u00e1 disponible en la versi\u00f3n web.',
  },
};

export function StripeProvider({
  children,
}: {
  children: React.ReactNode;
  publishableKey?: string;
}) {
  return <>{children}</>;
}

export function useStripe() {
  const initPaymentSheet = async (_params: InitPaymentSheetParams): Promise<StripeSheetResult> => UNSUPPORTED;
  const presentPaymentSheet = async (): Promise<StripeSheetResult> => UNSUPPORTED;
  return { initPaymentSheet, presentPaymentSheet };
}
