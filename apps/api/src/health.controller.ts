import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUE_RENDER } from '@ai-video-studio/shared-types';
import { DatabaseService } from './database/database.service';

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly databaseService: DatabaseService,
    @InjectQueue(QUEUE_RENDER) private readonly renderQueue: Queue
  ) {}

  @Get()
  async check() {
    try {
      await this.databaseService.db.execute(sql`select 1`);
      await this.renderQueue.getJobCounts('waiting');
    } catch (err) {
      throw new ServiceUnavailableException((err as Error).message);
    }
    return { status: 'ok', timestamp: new Date().toISOString() };
  }
}
