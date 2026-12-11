import axios, { AxiosError, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import type { ApiResponse } from '@ai-video-studio/shared-types';
import { API_URL } from './config';
import { AuthTokens, tokenStore } from './tokens';

export const api = axios.create({
  baseURL: `${API_URL}/api`,
  headers: { 'Content-Type': 'application/json' },
});

/** Extracts the most useful human-readable message from an axios / unknown error. */
export function getErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as Partial<ApiResponse> | undefined;
    if (body && typeof body.error === 'string' && body.error) return body.error;
    if (body && typeof body.message === 'string' && body.message) return body.message;
    if (!err.response) return 'Cannot reach the server. Check your connection.';
    return fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** HTTP status of an axios error, or undefined. */
export function getErrorStatus(err: unknown): number | undefined {
  return axios.isAxiosError(err) ? err.response?.status : undefined;
}

type RetriableConfig = InternalAxiosRequestConfig & { _retry?: boolean };

api.interceptors.request.use((config) => {
  const token = tokenStore.getAccess();
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  return config;
});

// --- Token refresh (single flight) ------------------------------------------------------------
let refreshInFlight: Promise<string | null> | null = null;

async function requestNewTokens(): Promise<string | null> {
  const refreshToken = tokenStore.getRefresh();
  if (!refreshToken) return null;
  try {
    // plain axios: must not go through the interceptors below
    const { data } = await axios.post<ApiResponse<{ tokens: AuthTokens }>>(`${API_URL}/api/auth/refresh`, {
      refreshToken,
    });
    const tokens = data.data?.tokens;
    if (!tokens) throw new Error('Malformed refresh response');
    // Refresh tokens rotate: the new one MUST replace the old one or the next refresh will fail.
    tokenStore.set(tokens);
    return tokens.accessToken;
  } catch (err) {
    const status = getErrorStatus(err);
    // Only a definitive rejection ends the session; a network blip must not log the user out.
    if (status === 400 || status === 401 || status === 403) tokenStore.clear();
    return null;
  }
}

/** All concurrent 401s share one refresh request; the others wait for its result. */
function refreshAccessToken(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = requestNewTokens().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

function isAuthEndpoint(url: string | undefined): boolean {
  return !!url && url.startsWith('/auth/');
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined;
    if (error.response?.status !== 401 || !original || original._retry || isAuthEndpoint(original.url)) {
      return Promise.reject(error);
    }
    original._retry = true;

    const sentHeader = original.headers.get('Authorization');
    const current = tokenStore.getAccess();
    // Another request already refreshed while this one was in flight: just retry with the new token.
    const token = current && sentHeader !== `Bearer ${current}` ? current : await refreshAccessToken();
    if (!token) return Promise.reject(error);

    original.headers.set('Authorization', `Bearer ${token}`);
    return api(original as AxiosRequestConfig);
  }
);
