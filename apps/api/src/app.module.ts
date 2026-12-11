import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import * as path from 'path';

import { validateEnv } from './config/env';
import { DatabaseModule } from './database/database.module';
import { QueuesModule } from './queues/queues.module';
import { StorageModule } from './storage/storage.module';
import { MailModule } from './mail/mail.module';
import { AccessModule } from './common/access/access.module';
import { BillingModule } from './billing/billing.module';
import { AuthModule } from './auth/auth.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { ProjectsModule } from './projects/projects.module';
import { MediaModule } from './media/media.module';
import { RenderingModule } from './rendering/rendering.module';
import { AiModule } from './ai/ai.module';
import { EditorModule } from './editor/editor.module';
import { TemplatesModule } from './templates/templates.module';
import { AdminModule } from './admin/admin.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      envFilePath: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')],
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    ServeStaticModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          rootPath: path.resolve(process.cwd(), config.getOrThrow<string>('LOCAL_STORAGE_PATH')),
          serveRoot: '/storage',
          serveStaticOptions: {
            index: false,
            fallthrough: true,
            dotfiles: 'deny',
            setHeaders: (res) => {
              res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
              res.setHeader('Access-Control-Allow-Origin', '*');
              res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
            },
          },
        },
      ],
    }),
    DatabaseModule,
    QueuesModule,
    StorageModule,
    MailModule,
    AccessModule,
    BillingModule,
    AuthModule,
    WorkspacesModule,
    ProjectsModule,
    MediaModule,
    RenderingModule,
    AiModule,
    EditorModule,
    TemplatesModule,
    AdminModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
