import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { FfmpegAnalysisService } from './analysis/ffmpeg-analysis.service';
import { AiProviderRegistry } from './providers/provider.registry';

@Module({
  imports: [ProjectsModule],
  controllers: [AiController],
  providers: [AiService, AiProviderRegistry, FfmpegAnalysisService],
  exports: [AiService],
})
export class AiModule {}
