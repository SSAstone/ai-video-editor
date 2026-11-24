import { Module } from '@nestjs/common';
import { RenderingService } from './rendering.service';
import { RenderingController } from './rendering.controller';
import { EditorModule } from '../editor/editor.module';

@Module({
  imports: [EditorModule],
  controllers: [RenderingController],
  providers: [RenderingService],
  exports: [RenderingService],
})
export class RenderingModule {}

