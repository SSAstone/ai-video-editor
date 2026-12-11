const ACCESS_KEY = 'access_token';
const REFRESH_KEY = 'refresh_token';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

type TokenListener = (accessToken: string | null) => void;

const listeners = new Set<TokenListener>();

function emit(accessToken: string | null) {
  listeners.forEach((listener) => listener(accessToken));
}

/** Single source of truth for the JWT pair (localStorage) plus change notifications. */
export const tokenStore = {
  getAccess(): string | null {
    return typeof window === 'undefined' ? null : localStorage.getItem(ACCESS_KEY);
  },
  getRefresh(): string | null {
    return typeof window === 'undefined' ? null : localStorage.getItem(REFRESH_KEY);
  },
  set(tokens: AuthTokens): void {
    localStorage.setItem(ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
    emit(tokens.accessToken);
  },
  clear(): void {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    emit(null);
  },
  /** Called whenever the access token changes (login, refresh, logout). */
  subscribe(listener: TokenListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
