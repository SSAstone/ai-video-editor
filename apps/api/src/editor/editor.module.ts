import { Global, Module } from '@nestjs/common';
import { EditorGateway } from './editor.gateway';
import { WorkerEventsBridge } from './worker-events.bridge';

@Global()
@Module({
  providers: [EditorGateway, WorkerEventsBridge],
  exports: [EditorGateway],
})
export class EditorModule {}
