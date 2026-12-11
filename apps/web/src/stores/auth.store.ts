import { create } from 'zustand';
import type { ApiResponse, UserRole, WorkspaceRole } from '@ai-video-studio/shared-types';
import { api } from '../lib/api';
import { AuthTokens, tokenStore } from '../lib/tokens';
import { socketClient } from '../lib/socket';

export interface UserSession {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  avatarUrl?: string | null;
  isEmailVerified: boolean;
}

export interface WorkspaceSession {
  id: string;
  name: string;
  role: WorkspaceRole;
}

interface AuthPayload {
  user: UserSession;
  currentWorkspace: WorkspaceSession;
  tokens: AuthTokens;
}

interface AuthState {
  user: UserSession | null;
  workspace: WorkspaceSession | null;
  workspaces: WorkspaceSession[];
  isAuthenticated: boolean;
  isLoading: boolean;
  initAuth: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (fullName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setWorkspace: (ws: WorkspaceSession) => void;
  fetchWorkspaces: () => Promise<void>;
  markEmailVerified: () => void;
}

const USER_KEY = 'user_session';
const WORKSPACE_KEY = 'workspace_session';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function clearSessionStorage() {
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(WORKSPACE_KEY);
}

let initialised = false;

export const useAuthStore = create<AuthState>((set, get) => {
  function applySession({ user, currentWorkspace, tokens }: AuthPayload) {
    tokenStore.set(tokens);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    localStorage.setItem(WORKSPACE_KEY, JSON.stringify(currentWorkspace));
    set({ user, workspace: currentWorkspace, isAuthenticated: true, isLoading: false });
    void get().fetchWorkspaces();
  }

  return {
    user: null,
    workspace: null,
    workspaces: [],
    isAuthenticated: false,
    isLoading: true,

    initAuth: () => {
      if (typeof window === 'undefined' || initialised) return;
      initialised = true;

      // A refresh failure (or a logout in another tab) clears the tokens: drop the session with them.
      tokenStore.subscribe((accessToken) => {
        if (accessToken === null && get().isAuthenticated) {
          clearSessionStorage();
          set({ user: null, workspace: null, workspaces: [], isAuthenticated: false });
        }
      });
      window.addEventListener('storage', (e) => {
        if (e.key === 'access_token' && e.newValue === null && get().isAuthenticated) {
          clearSessionStorage();
          set({ user: null, workspace: null, workspaces: [], isAuthenticated: false });
        }
      });

      const user = readJson<UserSession>(USER_KEY);
      if (tokenStore.getAccess() && user) {
        set({ user, workspace: readJson<WorkspaceSession>(WORKSPACE_KEY), isAuthenticated: true, isLoading: false });
        socketClient.start();
        void get().fetchWorkspaces();
        // Re-validate the stored session (also refreshes the user flags such as email verification)
        api
          .get<ApiResponse<UserSession>>('/auth/me')
          .then(({ data }) => {
            if (data.data) {
              localStorage.setItem(USER_KEY, JSON.stringify(data.data));
              set({ user: data.data });
            }
          })
          .catch(() => undefined); // 401 → interceptor refreshes or clears the tokens
        return;
      }
      set({ isLoading: false });
    },

    login: async (email, password) => {
      const { data } = await api.post<ApiResponse<AuthPayload>>('/auth/login', { email, password });
      if (!data.data) throw new Error('Malformed login response');
      applySession(data.data);
    },

    register: async (fullName, email, password) => {
      const { data } = await api.post<ApiResponse<AuthPayload>>('/auth/register', { fullName, email, password });
      if (!data.data) throw new Error('Malformed registration response');
      applySession(data.data);
    },

    logout: async () => {
      const refreshToken = tokenStore.getRefresh();
      // Revoke server-side first (best effort) so the refresh token cannot be replayed
      if (refreshToken) {
        await api.post('/auth/logout', { refreshToken }).catch(() => undefined);
      }
      clearSessionStorage();
      tokenStore.clear();
      socketClient.reset();
      set({ user: null, workspace: null, workspaces: [], isAuthenticated: false });
    },

    setWorkspace: (ws) => {
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(ws));
      set({ workspace: ws });
    },

    fetchWorkspaces: async () => {
      try {
        const { data } = await api.get<ApiResponse<WorkspaceSession[]>>('/workspaces');
        const list = Array.isArray(data.data) ? data.data : [];
        set({ workspaces: list });
        const current = get().workspace;
        // keep the active workspace valid (it may have been removed, or never stored)
        if (list.length > 0 && (!current || !list.some((w) => w.id === current.id))) {
          get().setWorkspace(list[0]);
        }
      } catch (err) {
        console.warn('Failed to fetch workspaces:', err);
      }
    },

    markEmailVerified: () => {
      const user = get().user;
      if (!user) return;
      const next = { ...user, isEmailVerified: true };
      localStorage.setItem(USER_KEY, JSON.stringify(next));
      set({ user: next });
    },
  };
});
