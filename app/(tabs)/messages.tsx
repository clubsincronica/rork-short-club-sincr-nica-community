import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  ActivityIndicator,
  Alert,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Search, MessageCircle } from 'lucide-react-native';
import { Colors } from '@/constants/colors';
import { apiRequest } from '@/utils/api';
import { useUser } from '@/hooks/user-store';
import { getSocket } from '@/utils/socket';
import { messageEventBus } from '@/utils/messageEventBus';

interface Conversation {
  id: number;
  otherUserId: number;
  name: string;
  avatar: string | null;
  lastMessage: string | null;
  lastMessageTime: string | null;
  unreadCount: number;
}

interface ChatMessage {
  id: number;
  conversation_id: number;
  sender_id: number;
  receiver_id: number;
  text: string;
  created_at: string;
}

/** Sólo http(s)/data: sirven en todos los dispositivos (file:// es local). */
function usableAvatar(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('data:')) {
    return value;
  }
  return null;
}

function mapConversation(raw: any): Conversation {
  return {
    id: Number(raw?.id),
    otherUserId: Number(raw?.other_user_id),
    name: raw?.name || 'Usuario',
    avatar: usableAvatar(raw?.avatar),
    lastMessage: raw?.last_message || null,
    lastMessageTime: raw?.last_message_time || raw?.created_at || null,
    unreadCount: Number(raw?.unread_count) || 0,
  };
}

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { day: '2-digit', month: '2-digit' });
}

export default function MessagesScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    startConversationWith?: string;
    userName?: string;
    userAvatar?: string;
  }>();
  const { currentUser } = useUser();
  const currentUserId = currentUser ? Number(currentUser.id) : null;

  const [searchQuery, setSearchQuery] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [draft, setDraft] = useState('');

  const scrollViewRef = useRef<ScrollView>(null);
  const handledStartRef = useRef(false);

  const loadConversations = useCallback(async () => {
    if (!currentUserId) return;
    try {
      setListError(null);
      const rows = await apiRequest<any[]>(
        `/api/conversations/user/${currentUserId}`,
        { auth: true }
      );
      setConversations((Array.isArray(rows) ? rows : []).map(mapConversation));
    } catch (error: any) {
      setListError(error?.message || 'No se pudieron cargar los mensajes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUserId]);

  const markConversationRead = useCallback(
    (conversationId: number) => {
      if (!currentUserId) return;
      apiRequest(`/api/conversations/${conversationId}/read`, {
        method: 'POST',
        auth: true,
        body: { userId: currentUserId },
      }).catch(() => {
        // El badge sin leer es cosmético: no romper la pantalla por eso.
      });
    },
    [currentUserId]
  );

  const loadMessages = useCallback(
    async (conversationId: number) => {
      setMessagesLoading(true);
      try {
        const res = await apiRequest<{ messages: any[] }>(
          `/api/conversations/${conversationId}/messages?limit=100`,
          { auth: true }
        );
        const rows = Array.isArray(res?.messages) ? res.messages : [];

        // El historial en prod tiene mensajes con `conversation_id` de otro
        // chat (bug del socket: se guardaban con el id que mandaba el
        // cliente). Se filtran los que no son de esta conversación para que
        // no aparezcan mensajes ajenos en el chat.
        //
        // Para saber el otro participante no se usa el estado `conversations`
        // (puede no estar cargado todavía): se deduce del propio mensaje.
        // Regla: un mensaje es válido si va entre yo y el otro, y nunca
        // sender === receiver (no se puede mandar un mensaje a sí mismo).
        const me = Number(currentUserId);
        const belongs = (row: any) => {
          const sender = Number(row?.sender_id);
          const receiver = Number(row?.receiver_id);
          if (!Number.isFinite(sender) || !Number.isFinite(receiver)) return false;
          if (sender === receiver) return false;
          if (sender === me) return true;   //yo → otro
          if (receiver === me) return true;  //otro → yo
          return false;
        };

        const clean = rows.filter(belongs);

        setMessages(
          clean.map((row) => ({
            id: Number(row.id),
            conversation_id: Number(row.conversation_id),
            sender_id: Number(row.sender_id),
            receiver_id: Number(row.receiver_id),
            text: String(row.text ?? ''),
            created_at: String(row.created_at ?? ''),
          }))
        );
        markConversationRead(conversationId);
        loadConversations();
      } catch (error: any) {
        Alert.alert(
          'Error',
          error?.message || 'No se pudieron cargar los mensajes de este chat.'
        );
      } finally {
        setMessagesLoading(false);
      }
    },
    [markConversationRead, loadConversations, currentUserId]
  );

  // Carga inicial de la lista de conversaciones.
  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Handoff desde user-profile / UserProfileView: crear (o traer) la
  // conversación y abrirla.
  useEffect(() => {
    if (!currentUserId || handledStartRef.current) return;
    const otherUserId = Number(params.startConversationWith);
    if (!params.startConversationWith || Number.isNaN(otherUserId)) return;
    handledStartRef.current = true;

    (async () => {
      try {
        const conversation = await apiRequest<any>('/api/conversations', {
          method: 'POST',
          auth: true,
          body: { user1Id: currentUserId, user2Id: otherUserId },
        });
        await loadConversations();
        if (conversation?.id) {
          setSelectedId(Number(conversation.id));
        }
      } catch (error: any) {
        Alert.alert(
          'Error',
          error?.message || 'No se pudo iniciar la conversación.'
        );
      }
    })();
  }, [currentUserId, params.startConversationWith, loadConversations]);

  // El chat abierto recibe mensajes en vivo por socket (fan-out global ya
  // montado en _layout) y la lista se refresca para reflejar el último mensaje.
  useEffect(() => {
    const unsubscribe = messageEventBus.onNewMessage((message) => {
      const conversationId = Number(message.conversation_id);

      if (selectedId != null && conversationId === selectedId) {
        setMessages((prev) =>
          prev.some((item) => item.id === Number(message.id))
            ? prev
            : [
                ...prev,
                {
                  id: Number(message.id),
                  conversation_id: conversationId,
                  sender_id: Number(message.sender_id),
                  receiver_id: Number(message.receiver_id),
                  text: String(message.text ?? ''),
                  created_at: String(message.created_at ?? ''),
                },
              ]
        );
        markConversationRead(selectedId);
      }

      loadConversations();
      return true;
    });
    return unsubscribe;
  }, [selectedId, loadConversations, markConversationRead]);

  // Errores de envío del backend (message:error). Se escuchan por el bus:
  // el socket global es quien lo crea y publica ahí el error. Antes esta
  // pantalla tomaba el socket al montarse y, si todavía no existía, el
  // handler nunca se registraba.
  useEffect(() => {
    const unsubscribe = messageEventBus.onError((message) => {
      Alert.alert('No se pudo enviar', message || 'Error al enviar el mensaje.');
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (messages.length > 0) {
      const timer = setTimeout(
        () => scrollViewRef.current?.scrollToEnd({ animated: false }),
        80
      );
      return () => clearTimeout(timer);
    }
  }, [messages.length]);

  const selectConversation = (conversation: Conversation) => {
    setSelectedId(conversation.id);
    setMessages([]);
    loadMessages(conversation.id);
  };

  const sendDraft = () => {
    const text = draft.trim();
    const conversation = conversations.find((item) => item.id === selectedId);
    if (!text || !conversation || selectedId == null) return;

    // El envío va por HTTP como camino PRINCIPAL: la respuesta trae el
    // mensaje ya guardado, así que lo que "veo" al enviar es exactamente lo
    // que quedó en la base. Antes el envío dependía sólo del socket y su
    // eco: si el eco no volvía, el mensaje se perdía sin aviso ("algunos se
    // mandan y otros no los veo"). El backend sigue emitiendo `message:new`
    // por socket, así que el otro usuario lo recibe en vivo igual.
    void sendViaHttp(conversation, text);
  };

  /**
   * Envío por HTTP. El backend valida que el usuario sea participante de la
   * conversación y deriva el receptor del chat, así que no se puede mandar a
   * una conversación ajena. Si falla por red (no por validación del
   * servidor), se reintenta por socket como último recurso.
   */
  const sendViaHttp = async (conversation: Conversation, text: string) => {
    try {
      const res = await apiRequest<any>(
        `/api/conversations/${conversation.id}/messages`,
        { method: 'POST', auth: true, body: { text } }
      );
      const row = res?.message ?? res;
      setMessages((prev) =>
        prev.some((item) => item.id === Number(row?.id))
          ? prev
          : [
              ...prev,
              {
                id: Number(row?.id),
                conversation_id: Number(row?.conversation_id ?? conversation.id),
                sender_id: Number(row?.sender_id ?? currentUserId),
                receiver_id: Number(row?.receiver_id ?? conversation.otherUserId),
                text: String(row?.text ?? text),
                created_at: String(row?.created_at ?? new Date().toISOString()),
              },
            ]
      );
      setDraft('');
      loadConversations();
    } catch (error: any) {
      // Fallback: si no hubo conexión (error de red "duro"), se reintenta por
      // socket. NO se reintenta si el error vino del servidor (validación,
      // 4xx/5xx) ni si fue un timeout: en esos casos el servidor pudo haber
      // guardado el mensaje y un reintento lo duplicaría.
      const socket = getSocket();
      const status = error?.status;
      const isTimeout = String(error?.message || '').includes('tardó demasiado');
      const isHardNetworkError = (status === 0 || status == null) && !isTimeout;

      if (socket?.connected && isHardNetworkError) {
        socket.emit('message:send', {
          conversationId: conversation.id,
          receiverId: conversation.otherUserId,
          text,
        });
        setDraft('');
        return;
      }

      Alert.alert(
        'No se pudo enviar',
        error?.message || 'Error al enviar el mensaje.'
      );
    }
  };

  const filteredConversations = conversations.filter((conversation) => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    return (
      conversation.name.toLowerCase().includes(query) ||
      (conversation.lastMessage ?? '').toLowerCase().includes(query)
    );
  });

  const selectedConversation =
    conversations.find((item) => item.id === selectedId) ?? null;
  const unreadTotal = conversations.reduce(
    (sum, conversation) => sum + conversation.unreadCount,
    0
  );

  const renderConversationList = () => {
    if (loading) {
      return (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      );
    }

    if (listError) {
      return (
        <View style={styles.centerState}>
          <MessageCircle size={32} color={Colors.textLight} />
          <Text style={styles.centerStateTitle}>{listError}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => {
              setLoading(true);
              loadConversations();
            }}
          >
            <Text style={styles.retryButtonText}>Reintentar</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (filteredConversations.length === 0) {
      return (
        <View style={styles.centerState}>
          <MessageCircle size={32} color={Colors.textLight} />
          <Text style={styles.centerStateTitle}>
            {conversations.length === 0
              ? 'Todavía no tenés conversaciones.'
              : 'No encontramos conversaciones con esa búsqueda.'}
          </Text>
        </View>
      );
    }

    return (
      <ScrollView
        style={styles.conversationsList}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadConversations();
            }}
            tintColor={Colors.primary}
          />
        }
      >
        {filteredConversations.map((conversation) => (
          <TouchableOpacity
            key={conversation.id}
            style={[
              styles.conversationItem,
              selectedConversation?.id === conversation.id &&
                styles.selectedConversation,
            ]}
            onPress={() => selectConversation(conversation)}
            testID={`conversation-${conversation.id}`}
          >
            <View style={styles.avatarContainer}>
              {conversation.avatar ? (
                <Image
                  source={{ uri: conversation.avatar }}
                  style={styles.avatar}
                />
              ) : (
                <View style={[styles.avatar, styles.avatarPlaceholder]} />
              )}
            </View>

            <View style={styles.conversationContent}>
              <View style={styles.conversationHeader}>
                <Text style={styles.participantName} numberOfLines={1}>
                  {conversation.name}
                </Text>
                <Text style={styles.timestamp}>
                  {formatTime(conversation.lastMessageTime)}
                </Text>
              </View>
              <View style={styles.messagePreview}>
                <Text style={styles.lastMessage} numberOfLines={1}>
                  {conversation.lastMessage ?? 'Sin mensajes todavía'}
                </Text>
                {conversation.unreadCount > 0 && (
                  <View style={styles.unreadBadge}>
                    <Text style={styles.unreadCount}>
                      {conversation.unreadCount}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>
    );
  };

  const renderChatView = () => {
    if (!selectedConversation) return null;

    return (
      <KeyboardAvoidingView
        style={styles.chatContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
      >
        <View style={styles.chatHeader}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={() => {
              setSelectedId(null);
              setMessages([]);
              setDraft('');
              loadConversations();
            }}
            testID="back-button"
          >
            <Text style={styles.backButtonText}>← Atrás</Text>
          </TouchableOpacity>

          <View style={styles.chatHeaderInfo}>
            {selectedConversation.avatar ? (
              <Image
                source={{ uri: selectedConversation.avatar }}
                style={styles.chatAvatar}
              />
            ) : (
              <View style={[styles.chatAvatar, styles.avatarPlaceholder]} />
            )}
            <Text style={styles.chatParticipantName} numberOfLines={1}>
              {selectedConversation.name}
            </Text>
          </View>
        </View>

        {messagesLoading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color={Colors.primary} />
          </View>
        ) : (
          <ScrollView
            ref={scrollViewRef}
            style={styles.messagesContainer}
            showsVerticalScrollIndicator={false}
          >
            {messages.length === 0 && (
              <Text style={styles.emptyChatText}>
                Todavía no hay mensajes. Decí hola 👋
              </Text>
            )}
            {messages.map((message) => {
              // "Mío" = el emisor soy yo. Se compara con `String(...)` en
              // ambos lados (DNR 3: la API puede devolver el id como número y
              // el usuario como string) ⇒ con `===` mixto los enviados caían
              // del lado de los recibidos y el margen se invertía.
              const isMine = String(message.sender_id) === String(currentUserId);
              return (
                <View
                  key={message.id}
                  style={isMine ? styles.messageSent : styles.messageReceived}
                >
                  <Text style={styles.messageText}>{message.text}</Text>
                  <Text style={styles.messageTime}>
                    {formatTime(message.created_at)}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
        )}

        <View style={styles.messageInputContainer}>
          <TextInput
            style={styles.messageInput}
            placeholder="Escribe un mensaje..."
            placeholderTextColor={Colors.textLight}
            multiline
            value={draft}
            onChangeText={setDraft}
            testID="message-input"
          />
          <TouchableOpacity
            style={[
              styles.sendButton,
              !draft.trim() && styles.sendButtonDisabled,
            ]}
            onPress={sendDraft}
            disabled={!draft.trim()}
            testID="send-button"
          >
            <Text style={styles.sendButtonText}>Enviar</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    );
  };

  return (
    <View style={styles.container}>
      {!selectedConversation ? (
        <>
          <View style={[styles.header, { paddingTop: insets.top }]}>
            <View style={styles.headerContent}>
              <Text style={styles.headerTitle}>Mensajes</Text>
              <Text style={styles.headerSubtitle}>Conecta con tu comunidad</Text>

              <View style={styles.searchContainer}>
                <Search size={20} color={Colors.textLight} />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Buscar conversaciones..."
                  placeholderTextColor={Colors.textLight}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  testID="search-conversations"
                />
              </View>
            </View>
          </View>

          <View style={styles.content}>
            <View style={styles.statsContainer}>
              <View style={styles.statItem}>
                <MessageCircle size={20} color={Colors.text} />
                <Text style={styles.statValue}>{conversations.length}</Text>
                <Text style={styles.statLabel}>Chats Activos</Text>
              </View>
              <View style={styles.statItem}>
                <View
                  style={[styles.statIcon, { backgroundColor: Colors.warning }]}
                />
                <Text style={styles.statValue}>{unreadTotal}</Text>
                <Text style={styles.statLabel}>No Leídos</Text>
              </View>
            </View>

            {renderConversationList()}
          </View>
        </>
      ) : (
        renderChatView()
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  centerState: {
    flex: 1,
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 24,
  },
  centerStateTitle: {
    color: Colors.textLight,
    fontSize: 14,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 8,
    // Gold: `Colors.primary` sobre el fondo de la página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
  },
  retryButtonText: {
    color: Colors.textOnGold,
    fontSize: 14,
    fontWeight: '600',
  },
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    paddingBottom: 20,
    backgroundColor: Colors.background,
  },
  headerContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 16,
    color: Colors.textLight,
    marginBottom: 20,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 25,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    color: Colors.text,
  },
  content: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  statsContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 20,
    paddingHorizontal: 16,
    backgroundColor: Colors.surface,
    marginHorizontal: 16,
    marginTop: -10,
    borderRadius: 16,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 8,
  },
  statItem: {
    alignItems: 'center',
  },
  statIcon: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
  statValue: {
    fontSize: 18,
    fontWeight: '700',
    color: Colors.text,
    marginTop: 8,
  },
  statLabel: {
    fontSize: 12,
    color: Colors.textLight,
    marginTop: 4,
  },
  conversationsList: {
    flex: 1,
    paddingTop: 20,
  },
  conversationItem: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: Colors.surface,
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 16,
    shadowColor: Colors.shadow,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 8,
  },
  selectedConversation: {
    backgroundColor: Colors.surfaceStrong,
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  avatarContainer: {
    position: 'relative',
    marginRight: 12,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  avatarPlaceholder: {
    backgroundColor: Colors.surfaceLight,
  },
  conversationContent: {
    flex: 1,
  },
  conversationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  participantName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
    marginRight: 8,
  },
  timestamp: {
    fontSize: 12,
    color: Colors.textLight,
  },
  messagePreview: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  lastMessage: {
    fontSize: 14,
    color: Colors.textLight,
    flex: 1,
    marginRight: 8,
  },
  unreadBadge: {
    // Coral con tinta: el badge era `Colors.primary` sobre la card (1.05:1,
    // invisible). `Colors.accent` + `Colors.textOnGold` = 8.4:1.
    backgroundColor: Colors.accent,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  unreadCount: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
  chatContainer: {
    flex: 1,
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  backButton: {
    marginRight: 12,
  },
  backButtonText: {
    fontSize: 16,
    color: Colors.text,
    fontWeight: '500',
  },
  chatHeaderInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chatAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    marginRight: 12,
  },
  chatParticipantName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.text,
    flex: 1,
  },
  emptyChatText: {
    textAlign: 'center',
    color: Colors.textLight,
    fontSize: 14,
    marginTop: 32,
  },
  messagesContainer: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  messageReceived: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.surfaceStrong,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    borderBottomLeftRadius: 4,
    marginBottom: 16,
    maxWidth: '80%',
  },
  messageSent: {
    alignSelf: 'flex-end',
    // `Colors.primary` (#16293a) sobre el fondo de la página = 1.18:1: la
    // burbuja del mensaje enviado no se veía. `Colors.primaryDark` (#357188)
    // da 2.5:1 contra el fondo y 4.5:1 con el texto.
    backgroundColor: Colors.primaryDark,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    borderBottomRightRadius: 4,
    marginBottom: 16,
    maxWidth: '80%',
  },
  messageText: {
    fontSize: 14,
    color: Colors.text,
    lineHeight: 20,
  },
  messageTime: {
    fontSize: 11,
    color: Colors.textLight,
    marginTop: 4,
  },
  messageInputContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    alignItems: 'flex-end',
    gap: 12,
  },
  messageInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 14,
    maxHeight: 100,
    // react-native-web: sin `color` el TextInput cae al negro por defecto y el
    // texto mientras se escribe queda oscuro sobre `messageInputContainer`
    // (Colors.surface translúcido sobre fondo night sky) = ilegible.
    color: Colors.text,
  },
  sendButton: {
    // Gold: el botón de enviar era `Colors.primary` sobre el fondo de la
    // página = 1.18:1 (invisible).
    backgroundColor: Colors.gold,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 20,
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textOnGold,
  },
});
