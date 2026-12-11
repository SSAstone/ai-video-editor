import { Module } from '@nestjs/common';
import { RenderingService } from './rendering.service';
import { RenderingController } from './rendering.controller';

// Billing, storage, access and the BullMQ queues are provided by global modules.
@Module({
  controllers: [RenderingController],
  providers: [RenderingService],
  exports: [RenderingService],
})
export class RenderingModule {}
