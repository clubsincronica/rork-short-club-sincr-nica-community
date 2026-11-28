// react-native-web implementa `Alert.alert` como no-op (`static alert() {}`).
// En web lo reemplazamos por window.alert / window.confirm para que los avisos
// se vean y los callbacks (router.back, confirmaciones) realmente corran.
// En nativo no toca nada.
import { Alert, Platform } from 'react-native';

type AlertButton = {
  text?: string;
  onPress?: (value?: string) => void;
  style?: 'default' | 'cancel' | 'destructive';
};

function webAlert(title?: string, message?: string, buttons?: AlertButton[]): void {
  if (typeof window === 'undefined') return;

  const text = [title, message].filter(Boolean).join('\n\n');

  if (!buttons || buttons.length === 0) {
    window.alert(text);
    return;
  }

  if (buttons.length === 1) {
    window.alert(text);
    buttons[0]?.onPress?.();
    return;
  }

  const cancel = buttons.find((button) => button.style === 'cancel');
  const action = buttons.find((button) => button.style !== 'cancel') ?? buttons[0];

  if (cancel) {
    if (window.confirm(text)) action?.onPress?.();
    return;
  }

  if (window.confirm(text)) buttons[0]?.onPress?.();
}

export function installWebAlert(): void {
  if (Platform.OS !== 'web') return;
  if (typeof window === 'undefined') return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Alert as any).alert = webAlert;
}
