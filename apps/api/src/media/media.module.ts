import { BadRequestException, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { MulterModule } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { QUEUE_MEDIA, validateUpload } from '@ai-video-studio/shared-types';
import { MediaService } from './media.service';
import { MediaController } from './media.controller';
import { UploadAccessGuard } from './upload-access.guard';
import { decodeOriginalName } from './media.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_MEDIA }),
    MulterModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const tempDir = path.resolve(process.cwd(), config.getOrThrow<string>('LOCAL_STORAGE_PATH'), 'temp');
        fs.mkdirSync(tempDir, { recursive: true });
        return {
          // Streams straight to disk; the request body is never buffered in memory.
          storage: diskStorage({
            destination: tempDir,
            filename: (_req, _file, cb) => cb(null, `${uuidv4()}.upload`),
          }),
          limits: {
            fileSize: config.getOrThrow<number>('MAX_UPLOAD_SIZE_MB') * 1024 * 1024,
            files: 1,
            fields: 10,
          },
          fileFilter: (_req, file, cb) => {
            const result = validateUpload(decodeOriginalName(file.originalname), file.mimetype);
            if (!result.ok) return cb(new BadRequestException(result.reason), false);
            cb(null, true);
          },
        };
      },
    }),
  ],
  controllers: [MediaController],
  providers: [MediaService, UploadAccessGuard],
  exports: [MediaService],
})
export class MediaModule {}
