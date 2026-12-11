const isDev = process.env.NODE_ENV !== 'production';

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Base URL of the API (without the `/api` prefix). Set NEXT_PUBLIC_API_URL in the environment.
 * The localhost default is for local development only; production builds fall back to same-origin.
 */
export const API_URL = stripTrailingSlash(process.env.NEXT_PUBLIC_API_URL ?? (isDev ? 'http://localhost:4000' : ''));

/** Socket.IO endpoint; defaults to the API origin. */
export const SOCKET_URL = stripTrailingSlash(process.env.NEXT_PUBLIC_SOCKET_URL ?? API_URL);
