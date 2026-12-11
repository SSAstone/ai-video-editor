import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { REDIS_EVENTS_CHANNEL, SocketEvents, WorkerEvent } from '@ai-video-studio/shared-types';
import { EditorGateway } from './editor.gateway';

/** Subscribes to the Redis channel workers publish on and relays events to websocket rooms. */
@Injectable()
export class WorkerEventsBridge implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkerEventsBridge.name);
  private subscriber?: Redis;

  constructor(
    private readonly config: ConfigService,
    private readonly gateway: EditorGateway
  ) {}

  async onModuleInit() {
    this.subscriber = new Redis({
      host: this.config.getOrThrow<string>('REDIS_HOST'),
      port: this.config.getOrThrow<number>('REDIS_PORT'),
      password: this.config.get<string>('REDIS_PASSWORD') || undefined,
    });
    await this.subscriber.subscribe(REDIS_EVENTS_CHANNEL);
    this.subscriber.on('message', (_channel, raw) => {
      try {
        this.dispatch(JSON.parse(raw) as WorkerEvent);
      } catch (err) {
        this.logger.warn(`Ignoring malformed worker event: ${(err as Error).message}`);
      }
    });
  }

  async onModuleDestroy() {
    await this.subscriber?.quit();
  }

  private dispatch(event: WorkerEvent) {
    switch (event.type) {
      case 'render.progress':
        this.gateway.emitToProject(event.payload.projectId, SocketEvents.RENDER_PROGRESS, event.payload);
        break;
      case 'render.completed':
        this.gateway.emitToProject(event.payload.projectId, SocketEvents.RENDER_COMPLETED, event.payload);
        break;
      case 'render.failed':
        this.gateway.emitToProject(event.payload.projectId, SocketEvents.RENDER_FAILED, event.payload);
        break;
      case 'media.ready':
        this.gateway.emitToWorkspace(event.payload.workspaceId, SocketEvents.MEDIA_READY, event.payload);
        break;
      case 'media.failed':
        this.gateway.emitToWorkspace(event.payload.workspaceId, SocketEvents.MEDIA_FAILED, event.payload);
        break;
    }
  }
}
