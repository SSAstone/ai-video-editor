import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import { SocketEvents, WorkspaceRole } from '@ai-video-studio/shared-types';
import { DatabaseService } from '../database/database.service';
import { users } from '../database/schema';
import { AccessService } from '../common/access/access.service';
import { AuthUser } from '../auth/auth.types';

interface AuthedSocket extends Socket {
  data: { user?: AuthUser };
}

@WebSocketGateway({
  cors: {
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((o) => o.trim()),
    credentials: true,
  },
})
export class EditorGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(EditorGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly databaseService: DatabaseService,
    private readonly access: AccessService
  ) {}

  async handleConnection(client: AuthedSocket) {
    try {
      const token = (client.handshake.auth?.token as string | undefined) ?? '';
      const payload = this.jwtService.verify<{ sub: string }>(token);
      const [user] = await this.databaseService.db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
      if (!user) throw new Error('unknown user');
      client.data.user = {
        id: user.id,
        email: user.email,
        role: user.role as AuthUser['role'],
        fullName: user.fullName,
        avatarUrl: user.avatarUrl,
      };
    } catch {
      client.emit('error', { message: 'Authentication required' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage(SocketEvents.JOIN_PROJECT)
  async handleJoinProject(@ConnectedSocket() client: AuthedSocket, @MessageBody() data: { projectId: string }) {
    const user = client.data.user;
    if (!user) return { status: 'unauthorized' };
    try {
      await this.access.assertProjectAccess(user, data.projectId, WorkspaceRole.VIEWER);
    } catch {
      return { status: 'forbidden' };
    }
    const room = `project:${data.projectId}`;
    await client.join(room);
    return { status: 'joined', room };
  }

  @SubscribeMessage(SocketEvents.JOIN_WORKSPACE)
  async handleJoinWorkspace(@ConnectedSocket() client: AuthedSocket, @MessageBody() data: { workspaceId: string }) {
    const user = client.data.user;
    if (!user) return { status: 'unauthorized' };
    try {
      await this.access.assertWorkspaceAccess(user, data.workspaceId, WorkspaceRole.VIEWER);
    } catch {
      return { status: 'forbidden' };
    }
    await client.join(`workspace:${data.workspaceId}`);
    return { status: 'joined' };
  }

  @SubscribeMessage(SocketEvents.LEAVE_PROJECT)
  async handleLeaveProject(@ConnectedSocket() client: AuthedSocket, @MessageBody() data: { projectId: string }) {
    const room = `project:${data.projectId}`;
    await client.leave(room);
    return { status: 'left', room };
  }

  @SubscribeMessage(SocketEvents.PLAYHEAD_MOVE)
  handlePlayheadMove(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() data: { projectId: string; playhead: number }
  ) {
    const room = `project:${data.projectId}`;
    // only relay from sockets that actually joined the room
    if (!client.rooms.has(room)) return;
    client.to(room).emit(SocketEvents.PLAYHEAD_MOVE, { ...data, userId: client.data.user?.id });
  }

  emitToProject(projectId: string, event: string, payload: unknown) {
    this.server?.to(`project:${projectId}`).emit(event, payload);
  }

  emitToWorkspace(workspaceId: string, event: string, payload: unknown) {
    this.server?.to(`workspace:${workspaceId}`).emit(event, payload);
  }
}
