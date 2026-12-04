interface MessageEvent {
  id: number;
  conversation_id: number;
  sender_id: number;
  receiver_id: number;
  text: string;
  sender_name?: string;
  sender_avatar?: string;
  created_at: string;
}

type MessageHandler = (message: MessageEvent) => boolean | void; // Return true to stop propagation
type ErrorHandler = (message: string) => void;

class MessageEventBus {
  private listeners: MessageHandler[] = [];
  private errorListeners: ErrorHandler[] = [];

  emitNewMessage(message: MessageEvent) {
    // Call handlers in order - if one returns true, stop propagation
    for (const handler of this.listeners) {
      const stopPropagation = handler(message);
      if (stopPropagation === true) {
        console.log('📬 [Event Bus] Handler stopped propagation');
        break;
      }
    }
  }

  onNewMessage(handler: MessageHandler) {
    this.listeners.push(handler);
    // Return unsubscribe function
    return () => {
      const index = this.listeners.indexOf(handler);
      if (index > -1) {
        this.listeners.splice(index, 1);
      }
    };
  }

  /**
   * Errores de envío del socket (`message:error`).
   *
   * Antes cada pantalla que necesitara el error tomaba el socket con
   * `getSocket()` al montarse: si el socket todavía no existía (o se
   * recreaba), el handler nunca se registraba y el error se perdía en
   * silencio. Ahora el socket global (que es quien lo crea) publica el
   * error en el bus y todas las pantallas lo escuchan.
   */
  emitError(message: string) {
    for (const handler of this.errorListeners) {
      try {
        handler(message);
      } catch (e) {
        console.warn('📬 [Event Bus] Error handler failed:', e);
      }
    }
  }

  onError(handler: ErrorHandler) {
    this.errorListeners.push(handler);
    return () => {
      const index = this.errorListeners.indexOf(handler);
      if (index > -1) {
        this.errorListeners.splice(index, 1);
      }
    };
  }
}

export const messageEventBus = new MessageEventBus();
