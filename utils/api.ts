// Cliente HTTP único contra el backend real (Render).
// - Adjunta el JWT guardado en AsyncStorage cuando `auth: true`.
// - Nunca "traga" errores: lanza ApiError con el mensaje del backend.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from '@/utils/api-config';

export const AUTH_TOKEN_KEY = 'authToken';

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
}

function extractMessage(status: number, data: any): string {
  if (typeof data === 'string' && data.trim()) return data;
  const base = data?.error || data?.message || `Error ${status}`;
  const details = data?.details;
  if (Array.isArray(details) && details.length > 0) {
    const detail = details
      .map((d: any) => d?.msg || d?.message)
      .filter(Boolean)
      .join(', ');
    if (detail) return `${base}: ${detail}`;
  }
  return base;
}

export async function getAuthToken(): Promise<string | null> {
  return AsyncStorage.getItem(AUTH_TOKEN_KEY);
}

export async function apiRequest<T = any>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { method = 'GET', body, auth = false } = options;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (auth) {
    const token = await getAuthToken();
    if (!token) {
      throw new ApiError('Tu sesión expiró. Iniciá sesión de nuevo.', 401);
    }
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (__DEV__) console.error('apiRequest network error:', path, error);
    throw new ApiError('No pudimos conectar con el servidor. Revisá tu conexión.', 0);
  }

  const raw = await response.text();
  let data: any = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }

  if (!response.ok) {
    const message = extractMessage(response.status, data);
    if (__DEV__) console.error('apiRequest error:', method, path, response.status, message);
    throw new ApiError(message, response.status, data);
  }

  return data as T;
}
