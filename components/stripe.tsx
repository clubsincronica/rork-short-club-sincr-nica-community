// Native implementation: re-export the real Stripe SDK.
// Web uses stripe.web.tsx (Stripe is native-only and breaks the web bundle).
export { StripeProvider, useStripe } from '@stripe/stripe-react-native';
