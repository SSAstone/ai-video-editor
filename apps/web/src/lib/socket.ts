import { io, Socket } from 'socket.io-client';
import { SocketEvents } from '@ai-video-studio/shared-types';
import { SOCKET_URL } from './config';
import { tokenStore } from './tokens';

type Handler = (payload: never) => void;

/**
 * Authenticated Socket.IO client. The socket is (re)created whenever the access token changes,
 * and rooms are re-joined automatically after every (re)connect.
 */
class SocketClient {
  private socket: Socket | null = null;
  private readonly projectRooms = new Map<string, number>();
  private readonly workspaceRooms = new Map<string, number>();
  private readonly handlers = new Map<string, Set<Handler>>();
  private started = false;

  /** Starts tracking the auth token. Safe to call multiple times. */
  start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    tokenStore.subscribe(() => this.recreate());
    this.recreate();
  }

  private recreate(): void {
    this.teardown();
    const token = tokenStore.getAccess();
    if (!token) return;

    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelayMax: 10_000,
    });
    socket.on('connect', () => this.rejoinRooms());
    // the server disconnects sockets whose token was rejected; a token refresh recreates the socket
    for (const [event, set] of this.handlers) {
      set.forEach((handler) => socket.on(event, handler as never));
    }
    this.socket = socket;
  }

  private teardown(): void {
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
  }

  private rejoinRooms(): void {
    for (const projectId of this.projectRooms.keys()) {
      this.socket?.emit(SocketEvents.JOIN_PROJECT, { projectId });
    }
    for (const workspaceId of this.workspaceRooms.keys()) {
      this.socket?.emit(SocketEvents.JOIN_WORKSPACE, { workspaceId });
    }
  }

  private retain(map: Map<string, number>, id: string): boolean {
    const count = map.get(id) ?? 0;
    map.set(id, count + 1);
    return count === 0;
  }

  private release(map: Map<string, number>, id: string): boolean {
    const count = map.get(id) ?? 0;
    if (count <= 1) {
      map.delete(id);
      return count === 1;
    }
    map.set(id, count - 1);
    return false;
  }

  /** Joins a project room (reference counted). Returns a function that leaves it. */
  joinProject(projectId: string): () => void {
    this.start();
    if (this.retain(this.projectRooms, projectId) && this.socket?.connected) {
      this.socket.emit(SocketEvents.JOIN_PROJECT, { projectId });
    }
    return () => {
      if (this.release(this.projectRooms, projectId) && this.socket?.connected) {
        this.socket.emit(SocketEvents.LEAVE_PROJECT, { projectId });
      }
    };
  }

  /** Joins a workspace room (reference counted). Workspace rooms are left implicitly on disconnect. */
  joinWorkspace(workspaceId: string): () => void {
    this.start();
    if (this.retain(this.workspaceRooms, workspaceId) && this.socket?.connected) {
      this.socket.emit(SocketEvents.JOIN_WORKSPACE, { workspaceId });
    }
    return () => {
      this.release(this.workspaceRooms, workspaceId);
    };
  }

  /** Subscribes to a server event; survives socket re-creation. Returns an unsubscribe function. */
  on<T>(event: string, handler: (payload: T) => void): () => void {
    this.start();
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler);
    this.socket?.on(event, handler as never);
    return () => {
      set?.delete(handler as Handler);
      this.socket?.off(event, handler as never);
    };
  }

  /** Disconnects and forgets all rooms (used on logout). */
  reset(): void {
    this.teardown();
    this.projectRooms.clear();
    this.workspaceRooms.clear();
  }
}

export const socketClient = new SocketClient();
